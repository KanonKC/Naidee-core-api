import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { BadRequestError, NotFoundError } from "@/errors";
import { editedFields, eventCorrections, venueCorrections } from "@/libs/corrections";
import { findAiCall, writeCorrections } from "@/repositories/correction-logs.repository";
import { createVenue, updateVenue } from "@/repositories/venues.repository";
import { PUBLIC_REVIEW_STATUSES } from "@/repositories/events.repository";
import type { EventCorrection, EventUpdate } from "@/schemas/event-report.schema";

/** How many reports one inbox page reads. */
const LIST_LIMIT = 500;
const DAY_MS = 86_400_000;

const reportedEvent = {
    include: {
        venue: { select: { id: true, name: true, name_th: true } },
        raw_post: {
            select: { caption: true, permalink: true, posted_at: true, image_url: true, thumbnail_url: true, media_type: true, media_url: true, source: { select: { username: true } } }
        }
    }
} satisfies Prisma.EventDefaultArgs;

type EventRow = Prisma.EventGetPayload<{}>;

/** The columns to write, or an error when the result would not make sense. */
export function eventChanges(event: Pick<EventRow, "start_at" | "end_at" | "end_time_known" | "price_min" | "price_max">, update: EventUpdate): EventUpdate {
    const changes = { ...update };
    const next = { ...event, ...changes };
    // Without a date there is no time to know.
    if (changes.start_at === null) changes.start_time_known = false;
    if (changes.end_at === null) changes.end_time_known = false;
    // An end day without a time is stored as its midnight but lasts all of that day.
    const endsBy = next.end_at && next.end_at.getTime() + (next.end_time_known ? 0 : DAY_MS - 1);
    if ((changes.start_at !== undefined || changes.end_at !== undefined) && next.start_at && endsBy && endsBy < next.start_at.getTime()) {
        throw new BadRequestError("end_at must not be before start_at");
    }
    if ((changes.price_min !== undefined || changes.price_max !== undefined) && next.price_min !== null && next.price_max !== null && next.price_max < next.price_min) {
        throw new BadRequestError("price_max must not be below price_min");
    }
    return changes;
}

export class EventReportsRepository {
    async create(eventId: bigint, topic: string): Promise<void> {
        const event = await prisma.event.findFirst({ where: { id: eventId, is_event: true, review_status: { in: PUBLIC_REVIEW_STATUSES } }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");
        await prisma.eventReport.create({ data: { event_id: eventId, topic } });
    }

    /** Newest first, with the event each one is about. */
    list(open: boolean) {
        return prisma.eventReport.findMany({
            where: { status: open ? "open" : { not: "open" } },
            include: { event: reportedEvent },
            orderBy: open ? { created_at: "desc" } : { closed_at: "desc" },
            take: LIST_LIMIT
        });
    }

    corrections(eventIds: bigint[]) {
        return prisma.correctionLog.findMany({ where: { event_id: { in: eventIds } }, orderBy: { id: "desc" } });
    }

    async countOpenEvents(): Promise<number> {
        return (await prisma.eventReport.groupBy({ by: ["event_id"], where: { status: "open" } })).length;
    }

    /** The event, its venue, the log and the reports change together or not at all. */
    correct(eventId: bigint, { event: update, venue: venueUpdate, new_venue, note, report_ids }: EventCorrection, actor: string | null): Promise<void> {
        return prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
                const before = await tx.event.findUnique({ where: { id: eventId }, ...reportedEvent });
                if (!before) throw new NotFoundError("Event not found");

                const changes = eventChanges(before, update);
                if (new_venue) changes.venue_id = (await createVenue(tx, new_venue)).id;
                if (changes.venue_id && !(await tx.venue.findUnique({ where: { id: changes.venue_id } }))) {
                    throw new NotFoundError(`Venue not found: id=${changes.venue_id}`);
                }
                const after = await tx.event.update({ where: { id: eventId }, data: changes, ...reportedEvent });

                const call = await findAiCall(tx, before.raw_post_id);
                const answer = call?.answer ?? null;
                const corrections = eventCorrections(before, after, answer);
                if (corrections.length > 0) {
                    await tx.event.update({ where: { id: eventId }, data: { edited_fields: editedFields(before.edited_fields, corrections) } });
                }

                if (venueUpdate) {
                    const venueId = BigInt(venueUpdate.id);
                    if (venueId !== after.venue_id) throw new BadRequestError("venue.id is not the event's venue");
                    const venue = await updateVenue(tx, { ...venueUpdate, id: venueId });
                    // The model named the venue the event had, not one an admin just moved it to.
                    corrections.push(...venueCorrections(venue.before, venue.after, before.venue_id === venueId ? answer : null));
                }

                const open = await tx.eventReport.findMany({ where: { event_id: eventId, status: "open" }, select: { topic: true } });
                await writeCorrections(tx, corrections, {
                    actor,
                    note: note || null,
                    report_topics: [...new Set(open.map((report) => report.topic))].sort(),
                    post: { event_id: eventId, raw_post_id: before.raw_post_id, caption: before.raw_post.caption, posted_at: before.raw_post.posted_at },
                    call
                });
                await closeReports(tx, eventId, report_ids, "fixed", actor);
            },
            { timeout: 30_000 }
        );
    }

    dismiss(eventId: bigint, reportIds: bigint[], actor: string | null): Promise<void> {
        return closeReports(prisma, eventId, reportIds, "dismissed", actor);
    }
}

/** Only the reports the admin saw: one that came in meanwhile stays open. */
async function closeReports(tx: Prisma.TransactionClient, eventId: bigint, ids: bigint[], status: "fixed" | "dismissed", actor: string | null): Promise<void> {
    if (ids.length === 0) return;
    await tx.eventReport.updateMany({ where: { id: { in: ids }, event_id: eventId, status: "open" }, data: { status, closed_at: new Date(), closed_by: actor } });
}

export type ReportWithEvent = Awaited<ReturnType<EventReportsRepository["list"]>>[number];
export type CorrectionRow = Prisma.CorrectionLogGetPayload<{}>;
