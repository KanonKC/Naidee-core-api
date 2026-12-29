import { z } from "zod";
import { BadRequestError } from "@/errors";
import { CorrectionRow, EventReportsRepository, ReportWithEvent } from "@/repositories/event-reports.repository";
import { eventCorrectionSchema, reportCreateSchema, reportDismissSchema } from "@/schemas/event-report.schema";
import { pictureOf } from "@/services/events.service";

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
    return parsed.data;
}

function parseId(value: string): bigint {
    if (!/^\d{1,18}$/.test(value)) throw new BadRequestError(`Invalid event id: ${value}`);
    return BigInt(value);
}

function serializeEvent(event: ReportWithEvent["event"]) {
    return {
        id: event.id.toString(),
        venue_id: event.venue_id?.toString() ?? null,
        venue_name: event.venue ? event.venue.name_th ?? event.venue.name : null,
        is_event: event.is_event,
        title: event.title,
        address_detail: event.address_detail,
        start_at: event.start_at,
        end_at: event.end_at,
        start_time_known: event.start_time_known,
        end_time_known: event.end_time_known,
        price_text: event.price_text,
        price_min: event.price_min,
        price_max: event.price_max,
        categories: event.categories,
        tags: event.tags,
        registration_url: event.registration_url,
        review_status: event.review_status,
        confidence: event.confidence,
        post: {
            caption: event.raw_post.caption,
            permalink: event.raw_post.permalink,
            posted_at: event.raw_post.posted_at,
            username: event.raw_post.source.username,
            image_url: pictureOf(event.raw_post)
        }
    };
}

/** One entry per event, in the order its newest report comes. */
export function groupReports(reports: ReportWithEvent[], corrections: CorrectionRow[]) {
    const byEvent = new Map<bigint, ReportWithEvent[]>();
    for (const report of reports) byEvent.set(report.event_id, [...(byEvent.get(report.event_id) ?? []), report]);
    return [...byEvent].map(([eventId, group]) => ({
        event: serializeEvent(group[0].event),
        reports: group.map(({ id, topic, status, created_at, closed_at, closed_by }) => ({ id: id.toString(), topic, status, created_at, closed_at, closed_by })),
        corrections: corrections
            .filter((row) => row.event_id === eventId)
            .map(({ id, entity_type, field, old_value, new_value, note, actor, created_at }) => ({ id: id.toString(), entity_type, field, old_value, new_value, note, actor, created_at }))
    }));
}

export class EventReportsService {
    constructor(private readonly repository: EventReportsRepository = new EventReportsRepository()) {}

    async create(eventId: string, body: unknown): Promise<void> {
        await this.repository.create(parseId(eventId), parse(reportCreateSchema, body).topic);
    }

    async list(status: unknown) {
        if (status !== undefined && status !== "open" && status !== "closed") throw new BadRequestError("status must be open or closed");
        const reports = await this.repository.list(status !== "closed");
        const corrections = await this.repository.corrections([...new Set(reports.map((report) => report.event_id))]);
        return groupReports(reports, corrections);
    }

    async summary() {
        return { open: await this.repository.countOpenEvents() };
    }

    async correct(eventId: string, body: unknown, actor: string | undefined): Promise<void> {
        await this.repository.correct(parseId(eventId), parse(eventCorrectionSchema, body), actor ?? null);
    }

    async dismiss(eventId: string, body: unknown, actor: string | undefined): Promise<void> {
        await this.repository.dismiss(parseId(eventId), parse(reportDismissSchema, body).report_ids, actor ?? null);
    }
}
