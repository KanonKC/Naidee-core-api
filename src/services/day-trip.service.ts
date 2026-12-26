import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { BadRequestError, NotFoundError, UnauthorizedError } from "@/errors";
import { haversineMeters } from "@/libs/travel/geo";
import { looksLikeFood, MEAL_WINDOWS } from "@/libs/day-trip/food";
import { plan as runPlanner, PlannerStop } from "@/libs/day-trip/planner";
import { addDays, bangkokDate, bangkokInstant, DAY_MIN, daysBetween, isValidDate, parseClock } from "@/libs/day-trip/time";
import { visitWindow, VisitWindow } from "@/libs/day-trip/window";
import { DayTripsRepository, TripEvent } from "@/repositories/day-trips.repository";
import { serializeEvent } from "@/services/events.service";
import { Travel, TravelPoint, TravelTimeService } from "@/services/travel-time.service";

/** Kanon: at most 10 stops. */
export const MAX_STOPS = 10;
/** Same as how far ahead the map lists events. */
export const MAX_DAYS_AHEAD = 90;
/** A substitute further than this from the stop it replaces is not offered. */
const SUBSTITUTE_MAX_M = 8000;
const SUBSTITUTE_LIMIT = 10;
/** A walk longer than this, when rail is not an option, gets a warning. */
const LONG_WALK_MIN = 25;
/** A meal window counts as spent on the trip when at least this much of it is. */
const MEAL_OVERLAP_MIN = 60;

const point = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.string().trim().max(120).optional()
});
const eventId = z.union([z.string().regex(/^\d{1,19}$/), z.number().int().positive()]).transform(String);
const clock = z.string().refine((v) => parseClock(v) !== null, "must be HH:MM");

export const tripInputSchema = z
    .object({
        date: z.string().refine(isValidDate, "must be YYYY-MM-DD"),
        start: point,
        start_time: clock,
        /** null or missing: back to the start. */
        end: point.nullish(),
        /** Must be back by then; missing = midnight. */
        end_time: clock.nullish(),
        stops: z
            .array(z.object({ event_id: eventId, stay_min: z.number().int().min(10).max(600).optional() }))
            .min(1)
            .max(MAX_STOPS),
        order: z.enum(["optimize", "as_given"]).default("optimize")
    })
    .refine((v) => new Set(v.stops.map((s) => s.event_id)).size === v.stops.length, { message: "a stop is listed twice", path: ["stops"] })
    .refine((v) => !v.end_time || parseClock(v.end_time)! > parseClock(v.start_time)!, { message: "must be after start_time", path: ["end_time"] });

export type TripInput = z.infer<typeof tripInputSchema>;

const saveSchema = z.object({ title: z.string().trim().max(120).nullish(), input: tripInputSchema });
const alternativesSchema = z.object({
    input: tripInputSchema,
    unavailable_event_ids: z.array(eventId).min(1).max(MAX_STOPS)
});

export type DropReason = "not_found" | "not_on_date" | "does_not_fit";
export interface Warning {
    code: "no_meal" | "late" | "long_walk" | "dropped";
    message: string;
    event_id?: string;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    return parsed.data;
}

function hhmm(minutes: number): string {
    const m = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

function sameHash(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

function todayInBangkok(now: Date): string {
    return bangkokDate(now);
}

function venuePoint(event: TripEvent): TravelPoint {
    return { lat: event.venue!.lat!, lng: event.venue!.lng!, venueId: event.venue!.id };
}

function similarity(a: TripEvent, b: TripEvent): number {
    const cats = a.categories.filter((c) => b.categories.includes(c)).length;
    const tagsB = new Set(b.tags.map((t) => t.toLowerCase()));
    const tags = a.tags.filter((t) => tagsB.has(t.toLowerCase())).length;
    return cats * 2 + tags;
}

/**
 * Day Trip: Plan A from the stops the user picked, substitutes for a stop
 * they cannot go to, Plan B/C, and saving a plan behind a share link.
 */
export class DayTripService {
    constructor(
        private readonly repository: DayTripsRepository = new DayTripsRepository(),
        private readonly travelTime: Pick<TravelTimeService, "matrix"> = new TravelTimeService(),
        private readonly now: () => Date = () => new Date()
    ) {}

    async plan(body: unknown) {
        return this.makePlan(parse(tripInputSchema, body));
    }

    private checkDate(date: string) {
        const today = todayInBangkok(this.now());
        const ahead = daysBetween(today, date);
        if (ahead < 0) throw new BadRequestError("date: must be today or later");
        if (ahead > MAX_DAYS_AHEAD) throw new BadRequestError(`date: at most ${MAX_DAYS_AHEAD} days ahead`);
    }

    async makePlan(input: TripInput) {
        this.checkDate(input.date);
        const events = await this.repository.eventsByIds(input.stops.map((s) => BigInt(s.event_id)));
        const byId = new Map(events.map((e) => [e.id.toString(), e]));

        const dropped: { event_id: string; reason: DropReason }[] = [];
        const usable: { event: TripEvent; window: VisitWindow; stay: number }[] = [];
        for (const stop of input.stops) {
            const event = byId.get(stop.event_id);
            if (!event) {
                dropped.push({ event_id: stop.event_id, reason: "not_found" });
                continue;
            }
            const window = visitWindow(event, input.date);
            if (!window) {
                dropped.push({ event_id: stop.event_id, reason: "not_on_date" });
                continue;
            }
            const stay = Math.min(stop.stay_min ?? window.defaultStay, window.closesAt - window.opensAt);
            usable.push({ event, window, stay });
        }

        const startAt = parseClock(input.start_time)!;
        const endBy = input.end_time ? parseClock(input.end_time)! : DAY_MIN;
        const points: TravelPoint[] = [input.start, ...usable.map((u) => venuePoint(u.event)), input.end ?? input.start];
        const { router, travel } = await this.travelTime.matrix(points);
        const minutes = travel.map((row) => row.map((t) => t.minutes));

        const stops: PlannerStop[] = usable.map((u) => ({ window: u.window, stay: u.stay }));
        const result = runPlanner({ stops, travel: minutes, startAt, endBy, keepOrder: input.order === "as_given" });
        for (const k of result.dropped) dropped.push({ event_id: usable[k].event.id.toString(), reason: "does_not_fit" });

        // Waiting at the first stop just means leaving later: move the departure instead.
        let departAt = startAt;
        const first = result.visits[0];
        if (first && first.wait > 0) {
            departAt += first.wait;
            first.arrive += first.wait;
            first.wait = 0;
        }

        const at = (m: number) => bangkokInstant(input.date, m).toISOString();
        let from = 0;
        const legs: Travel[] = [];
        const visits = result.visits.map((v) => {
            const u = usable[v.stop];
            const leg = travel[from][v.stop + 1];
            legs.push(leg);
            from = v.stop + 1;
            const late = u.window.showStart !== null ? Math.max(0, v.arrive - u.window.showStart) : 0;
            return {
                event: serializeEvent(u.event),
                travel: leg,
                arrive_at: at(v.arrive),
                wait_min: v.wait,
                start_at: at(v.start),
                leave_at: at(v.leave),
                stay_min: u.stay,
                late_min: late,
                window: { opens: hhmm(u.window.opensAt), closes: u.window.closesAt >= DAY_MIN ? null : hhmm(u.window.closesAt) }
            };
        });
        const back = travel[from][points.length - 1];
        legs.push(back);

        const warnings: Warning[] = [];
        for (const v of visits) {
            if (v.late_min > 0) warnings.push({ code: "late", event_id: v.event.id, message: `ไปถึง ${v.event.title ?? "งานนี้"} หลังเริ่มไปแล้ว ${v.late_min} นาที` });
        }
        for (const d of dropped) {
            const title = byId.get(d.event_id)?.title ?? "งานหนึ่ง";
            const why = d.reason === "not_found" ? "ไม่พบงานนี้แล้ว" : d.reason === "not_on_date" ? "ไม่มีจัดในวันนั้น" : "จัดเวลาให้ทันไม่ได้";
            warnings.push({ code: "dropped", event_id: d.event_id, message: `${title}: ${why}` });
        }
        if (legs.some((l) => l.mode === "walk" && l.minutes > LONG_WALK_MIN)) {
            warnings.push({ code: "long_walk", message: `มีช่วงที่ต้องเดินเกิน ${LONG_WALK_MIN} นาทีและไม่มีรถไฟช่วยได้` });
        }
        const tripEnd = result.finish;
        const hasFood = result.visits.some((v) => looksLikeFood(usable[v.stop].event));
        if (!hasFood) {
            const meals = MEAL_WINDOWS.filter((w) => Math.min(tripEnd, w.to) - Math.max(departAt, w.from) >= MEAL_OVERLAP_MIN);
            if (meals.length > 0) {
                const names = meals.map((m) => (m.name === "lunch" ? "มื้อกลางวัน" : "มื้อเย็น")).join(" และ ");
                warnings.push({ code: "no_meal", message: `ทริปนี้คร่อม${names} แต่ยังไม่มีจุดที่น่าจะมีของกิน` });
            }
        }

        return {
            date: input.date,
            order: input.order,
            /** time: when to leave, which can be later than the earliest the user gave (earliest). */
            start: { ...input.start, time: hhmm(departAt), earliest: input.start_time, at: at(departAt) },
            end: { ...(input.end ?? input.start), same_as_start: !input.end, by: input.end_time ?? null },
            stops: visits,
            return_travel: back,
            finish_at: at(tripEnd),
            finished_in_time: tripEnd <= endBy,
            total_travel_min: legs.reduce((sum, l) => sum + l.minutes, 0),
            dropped,
            warnings,
            router
        };
    }

    /** Events to go to instead: same venue first, then similar ones nearby, all on the trip day. */
    async substitutes(eventIdParam: string, date: string, excludeParam: string[] = []) {
        const id = parse(eventId, eventIdParam);
        if (!isValidDate(date)) throw new BadRequestError("date: must be YYYY-MM-DD");
        const exclude = new Set([id, ...excludeParam]);
        const [original] = await this.repository.eventsByIds([BigInt(id)]);
        if (!original) throw new NotFoundError("Event not found");
        return this.rankSubstitutes(original, date, exclude);
    }

    private async rankSubstitutes(original: TripEvent, date: string, exclude: Set<string>) {
        const from = bangkokInstant(date, 0);
        const to = bangkokInstant(addDays(date, 1), 0);
        const candidates = await this.repository.eventsDuring(from, to);
        const origin = venuePoint(original);
        return candidates
            .filter((e) => !exclude.has(e.id.toString()) && visitWindow(e, date) !== null)
            .map((e) => {
                const sameVenue = e.venue!.id === original.venue!.id;
                const distance = Math.round(haversineMeters(origin, venuePoint(e)));
                return { e, sameVenue, score: similarity(original, e), distance };
            })
            .filter((c) => c.sameVenue || (c.score > 0 && c.distance <= SUBSTITUTE_MAX_M))
            .sort((a, b) => Number(b.sameVenue) - Number(a.sameVenue) || b.score - a.score || a.distance - b.distance)
            .slice(0, SUBSTITUTE_LIMIT)
            .map((c) => ({
                event: serializeEvent(c.e),
                reason: c.sameVenue ? ("same_venue" as const) : ("similar" as const),
                distance_m: c.distance
            }));
    }

    /**
     * Plan B and C when some stops cannot happen: every other stop stays, each
     * unavailable one is swapped for its best (B) or second best (C) substitute.
     * A stop with no substitute left is simply removed.
     */
    async alternatives(body: unknown) {
        const { input, unavailable_event_ids } = parse(alternativesSchema, body);
        this.checkDate(input.date);
        const unavailable = new Set(unavailable_event_ids);
        const originals = await this.repository.eventsByIds([...unavailable].map((id) => BigInt(id)));
        const taken = new Set(input.stops.map((s) => s.event_id));

        const options = await Promise.all(originals.map((e) => this.rankSubstitutes(e, input.date, taken)));
        const kept = input.stops.filter((s) => !unavailable.has(s.event_id));

        const plans: { label: "B" | "C"; swaps: { replaced_event_id: string; event_id: string | null }[]; input: TripInput; plan: Awaited<ReturnType<DayTripService["makePlan"]>> }[] = [];
        for (const [label, rank] of [["B", 0], ["C", 1]] as const) {
            const used = new Set<string>();
            const swaps: { replaced_event_id: string; event_id: string | null }[] = [];
            const stops = [...kept];
            originals.forEach((original, i) => {
                // Skip what an earlier swap in this plan already took.
                const pick = options[i].filter((o) => !used.has(o.event.id))[rank] ?? null;
                if (pick) {
                    used.add(pick.event.id);
                    stops.push({ event_id: pick.event.id, stay_min: undefined });
                }
                swaps.push({ replaced_event_id: original.id.toString(), event_id: pick?.event.id ?? null });
            });
            if (stops.length === 0) continue;
            // Plan C with nothing new to swap in would just repeat Plan B.
            const key = stops.map((s) => s.event_id).sort().join(",");
            if (plans.some((p) => p.input.stops.map((s) => s.event_id).sort().join(",") === key)) continue;
            plans.push({ label, swaps, input: { ...input, stops }, plan: await this.makePlan({ ...input, stops }) });
        }
        return { plans };
    }

    async save(body: unknown) {
        const { title, input } = parse(saveSchema, body);
        const plan = await this.makePlan(input);
        const shareToken = randomBytes(12).toString("base64url");
        const editToken = randomBytes(24).toString("base64url");
        const row = await this.repository.create({
            share_token: shareToken,
            edit_token_hash: hashToken(editToken),
            title: title ?? null,
            trip_date: new Date(`${input.date}T00:00:00Z`),
            input,
            plan: JSON.parse(JSON.stringify(plan))
        });
        return { ...this.serialize(row), edit_token: editToken };
    }

    async get(shareToken: string) {
        const row = await this.repository.findByShareToken(shareToken);
        if (!row) throw new NotFoundError("Trip not found");
        return this.serialize(row);
    }

    async update(shareToken: string, editToken: string | undefined, body: unknown) {
        const row = await this.authorize(shareToken, editToken);
        const { title, input } = parse(saveSchema, body);
        const plan = await this.makePlan(input);
        const updated = await this.repository.update(row.id, {
            title: title ?? null,
            trip_date: new Date(`${input.date}T00:00:00Z`),
            input,
            plan: JSON.parse(JSON.stringify(plan))
        });
        return this.serialize(updated);
    }

    async remove(shareToken: string, editToken: string | undefined) {
        const row = await this.authorize(shareToken, editToken);
        await this.repository.delete(row.id);
    }

    private async authorize(shareToken: string, editToken: string | undefined) {
        const row = await this.repository.findByShareToken(shareToken);
        if (!row) throw new NotFoundError("Trip not found");
        if (!editToken || !sameHash(hashToken(editToken), row.edit_token_hash)) throw new UnauthorizedError("Invalid edit token");
        return row;
    }

    private serialize(row: NonNullable<Awaited<ReturnType<DayTripsRepository["findByShareToken"]>>>) {
        return {
            share_token: row.share_token,
            title: row.title,
            date: row.trip_date.toISOString().slice(0, 10),
            input: row.input,
            plan: row.plan,
            created_at: row.created_at,
            updated_at: row.updated_at
        };
    }
}
