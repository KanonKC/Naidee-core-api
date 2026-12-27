import { test } from "node:test";
import assert from "node:assert/strict";
import { visitWindow } from "@/libs/day-trip/window";
import { plan } from "@/libs/day-trip/planner";
import { bangkokInstant } from "@/libs/day-trip/time";
import { DayTripService } from "@/services/day-trip.service";
import type { TripEvent } from "@/repositories/day-trips.repository";
import type { TravelMatrix, TravelPoint } from "@/services/travel-time.service";

const at = (date: string, clock: string) => bangkokInstant(date, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)));
const DAY = "2027-01-09";

test("visit window: a one-day show, a multi-day exhibition, an overnight party, another day", () => {
    const show = visitWindow({ start_at: at(DAY, "19:00"), end_at: at(DAY, "22:00"), start_time_known: true, end_time_known: true }, DAY)!;
    assert.deepEqual([show.opensAt, show.closesAt, show.isShow, show.defaultStay], [19 * 60, 22 * 60, true, 180]);

    const expo = { start_at: at("2027-01-01", "10:00"), end_at: at("2027-01-31", "20:00"), start_time_known: true, end_time_known: true };
    const mid = visitWindow(expo, DAY)!;
    assert.deepEqual([mid.opensAt, mid.closesAt, mid.isShow, mid.defaultStay], [600, 1200, false, 60]);

    const party = { start_at: at(DAY, "20:00"), end_at: at("2027-01-10", "02:00"), start_time_known: true, end_time_known: true };
    assert.equal(visitWindow(party, DAY)!.closesAt, 26 * 60);
    assert.equal(visitWindow(party, "2027-01-10"), null);

    const noTimes = visitWindow({ start_at: at(DAY, "00:00"), end_at: null, start_time_known: false, end_time_known: false }, DAY)!;
    assert.deepEqual([noTimes.opensAt, noTimes.closesAt, noTimes.isShow], [0, 1440, false]);

    assert.equal(visitWindow(expo, "2027-02-01"), null);
    // A show with only a start: arriving more than 30 min late does not count.
    const gig = visitWindow({ start_at: at(DAY, "18:00"), end_at: null, start_time_known: true, end_time_known: false }, DAY)!;
    assert.equal(gig.latestArrival, 18 * 60 + 30);
});

const open = (opensAt: number, closesAt: number) => ({ opensAt, closesAt, latestArrival: closesAt, isShow: false, showStart: null, defaultStay: 60 });
const flat = (n: number, minutes: number) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 0 : minutes)));

test("planner orders stops by their time windows and drops what cannot fit", () => {
    // Start 10:00. Stop 0 only in the evening, stop 1 only in the morning, stop 2 any time.
    const stops = [
        { window: open(18 * 60, 21 * 60), stay: 60 },
        { window: open(10 * 60, 12 * 60), stay: 60 },
        { window: open(0, 1440), stay: 60 }
    ];
    const result = plan({ stops, travel: flat(5, 20), startAt: 600, endBy: 1440 });
    assert.deepEqual(result.visits.map((v) => v.stop), [1, 2, 0]);
    assert.equal(result.visits[2].wait > 0, true);
    assert.deepEqual(result.dropped, []);

    // Back by 19:00: the evening stop no longer fits.
    const early = plan({ stops, travel: flat(5, 20), startAt: 600, endBy: 19 * 60 });
    assert.deepEqual(early.dropped, [0]);
    assert.ok(early.finish <= 19 * 60);

    // In the given order the morning stop is missed after the evening one.
    const kept = plan({ stops, travel: flat(5, 20), startAt: 600, endBy: 1440, keepOrder: true });
    assert.deepEqual(kept.visits.map((v) => v.stop), [0, 2]);
    assert.deepEqual(kept.dropped, [1]);
});

test("planner picks the shortest route among orders that fit everything", () => {
    // Points: 0 start, 1..3 stops on a line A-B-C, 4 end = start. Visiting in line order is shortest.
    const pos = [0, 1, 2, 3, 0];
    const travel = pos.map((a) => pos.map((b) => Math.abs(a - b) * 10));
    const stops = [0, 1, 2].map(() => ({ window: open(0, 1440), stay: 30 }));
    const result = plan({ stops, travel, startAt: 600, endBy: 1440 });
    assert.equal(result.finish, 600 + 60 + 90);
});

function tripEvent(id: number, venueId: number, lat: number, lng: number, extra: Partial<TripEvent> = {}): TripEvent {
    return {
        id: BigInt(id),
        raw_post_id: BigInt(id),
        venue_id: BigInt(venueId),
        address_detail: null,
        title: `Event ${id}`,
        start_at: at(DAY, "00:00"),
        end_at: null,
        start_time_known: false,
        end_time_known: false,
        price_text: null,
        price_min: null,
        price_max: null,
        categories: ["art"],
        tags: [],
        registration_url: null,
        is_event: true,
        confidence: "high",
        review_status: "approved",
        extracted_at: new Date(),
        created_at: new Date(),
        raw_post: { media_type: "IMAGE", image_url: null, thumbnail_url: null, media_url: null },
        venue: {
            id: BigInt(venueId),
            name: `Venue ${venueId}`,
            name_normalized: `venue ${venueId}`,
            name_th: null,
            address_text: null,
            lat,
            lng,
            geocoded_at: new Date(),
            marker_icon: null,
            radius_m: null,
            transit_tagged_at: null,
            created_at: new Date(),
            transit: []
        },
        ...extra
    } as TripEvent;
}

class FakeTrips {
    events: TripEvent[] = [];
    rows = new Map<string, any>();
    async eventsByIds(ids: bigint[]) {
        return this.events.filter((e) => ids.includes(e.id));
    }
    async eventsDuring() {
        return this.events;
    }
    async create(data: any) {
        const row = { id: BigInt(this.rows.size + 1), ...data, created_at: new Date(), updated_at: new Date() };
        this.rows.set(data.share_token, row);
        return row;
    }
    async findByShareToken(token: string) {
        return this.rows.get(token) ?? null;
    }
    async update(id: bigint, data: any) {
        const row = [...this.rows.values()].find((r) => r.id === id);
        Object.assign(row, data, { updated_at: new Date() });
        return row;
    }
    async delete(id: bigint) {
        for (const [k, r] of this.rows) if (r.id === id) this.rows.delete(k);
    }
}

const fakeTravel = {
    async matrix(points: TravelPoint[]): Promise<TravelMatrix> {
        return {
            router: "straight_line",
            travel: points.map((_, i) =>
                points.map((__, j) => ({ minutes: i === j ? 0 : 15, mode: "walk" as const, walk_min: i === j ? 0 : 15, walk_m: 1000, rail: null }))
            )
        };
    }
};

function service(repo: FakeTrips) {
    return new DayTripService(repo as any, fakeTravel, () => at("2027-01-08", "12:00"));
}

const input = (stops: string[], extra: object = {}) => ({
    date: DAY,
    start: { lat: 13.74, lng: 100.53 },
    start_time: "10:00",
    stops: stops.map((event_id) => ({ event_id })),
    ...extra
});

test("plan: timeline, dropped stops with reasons, meal warning", async () => {
    const repo = new FakeTrips();
    repo.events = [
        tripEvent(1, 1, 13.745, 100.534),
        tripEvent(2, 2, 13.73, 100.53, { start_at: at("2027-01-20", "10:00"), start_time_known: true }),
        tripEvent(3, 3, 13.75, 100.54, { start_at: at(DAY, "11:00"), end_at: at(DAY, "12:00"), start_time_known: true, end_time_known: true })
    ];
    const result = await service(repo).plan(input(["1", "2", "3", "99"]));
    assert.deepEqual(result.stops.map((s) => s.event.id), ["3", "1"]);
    assert.equal(result.stops[0].start_at, at(DAY, "11:00").toISOString());
    assert.equal(result.stops[0].stay_min, 60);
    assert.deepEqual(
        result.dropped.map((d) => `${d.event_id}:${d.reason}`).sort(),
        ["2:not_on_date", "99:not_found"]
    );
    assert.ok(result.warnings.some((w) => w.code === "no_meal"));
    assert.equal(result.total_travel_min, 45);
    // Stop 3 opens at 11:00, 15 min away: leave at 10:45 instead of waiting there.
    assert.equal(result.start.time, "10:45");
    assert.equal(result.stops[0].wait_min, 0);
    assert.equal(result.stops[0].arrive_at, at(DAY, "11:00").toISOString());

    repo.events.push(tripEvent(4, 4, 13.74, 100.535, { categories: ["market"] }));
    const withFood = await service(repo).plan(input(["1", "3", "4"]));
    assert.ok(!withFood.warnings.some((w) => w.code === "no_meal"));
});

test("plan rejects bad input: past date, too many stops, duplicates", async () => {
    const s = service(new FakeTrips());
    await assert.rejects(s.plan(input(["1"], { date: "2027-01-01" })), /today or later/);
    await assert.rejects(s.plan(input(Array.from({ length: 11 }, (_, i) => String(i + 1)))), /stops/);
    await assert.rejects(s.plan(input(["1", "1"])), /twice/);
    await assert.rejects(s.plan(input(["1"], { start_time: "25:00" })), /HH:MM/);
});

test("substitutes: same venue first, then similar nearby, never far or unrelated", async () => {
    const repo = new FakeTrips();
    repo.events = [
        tripEvent(1, 1, 13.745, 100.534, { tags: ["photo"] }),
        tripEvent(2, 2, 13.746, 100.535, { tags: ["photo"] }), // similar, near: score 3
        tripEvent(3, 1, 13.745, 100.534, { categories: ["music"] }), // same venue
        tripEvent(4, 4, 13.746, 100.536, { categories: ["film"] }), // unrelated
        tripEvent(5, 5, 14.2, 100.6), // similar but far
        tripEvent(6, 6, 13.75, 100.54) // similar: score 2
    ];
    const subs = await service(repo).substitutes("1", DAY);
    assert.deepEqual(subs.map((s) => s.event.id), ["3", "2", "6"]);
    assert.equal(subs[0].reason, "same_venue");
});

test("alternatives: Plan B takes the best substitute, Plan C the next", async () => {
    const repo = new FakeTrips();
    repo.events = [tripEvent(1, 1, 13.745, 100.534), tripEvent(2, 2, 13.746, 100.535), tripEvent(3, 3, 13.747, 100.536), tripEvent(7, 7, 13.73, 100.52, { categories: ["film"] })];
    const { plans } = await service(repo).alternatives({ input: input(["1", "7"]), unavailable_event_ids: ["1"] });
    assert.deepEqual(plans.map((p) => p.label), ["B", "C"]);
    assert.deepEqual(plans[0].input.stops.map((s) => s.event_id).sort(), ["2", "7"]);
    assert.deepEqual(plans[1].input.stops.map((s) => s.event_id).sort(), ["3", "7"]);
    assert.deepEqual(plans[0].swaps, [{ replaced_event_id: "1", event_id: "2" }]);
});

test("save, view, edit with the token only, delete", async () => {
    const repo = new FakeTrips();
    repo.events = [tripEvent(1, 1, 13.745, 100.534)];
    const s = service(repo);
    const saved = await s.save({ title: "เที่ยวสยาม", input: input(["1"]) });
    assert.ok(saved.share_token.length >= 16 && saved.edit_token.length >= 32);
    assert.ok(![...repo.rows.values()][0].edit_token_hash.includes(saved.edit_token));

    const viewed = await s.get(saved.share_token);
    assert.equal(viewed.title, "เที่ยวสยาม");
    assert.equal("edit_token" in viewed, false);

    await assert.rejects(s.update(saved.share_token, "wrong", { input: input(["1"]) }), /Invalid edit token/);
    await assert.rejects(s.update(saved.share_token, undefined, { input: input(["1"]) }), /Invalid edit token/);
    const updated = await s.update(saved.share_token, saved.edit_token, { title: "ใหม่", input: input(["1"]) });
    assert.equal(updated.title, "ใหม่");

    await s.remove(saved.share_token, saved.edit_token);
    await assert.rejects(s.get(saved.share_token), /not found/);
});
