/** What an admin's edit changed, field by field, for correction_logs. No database here. */

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Origin = "ai" | "geocoder" | "system" | "admin";

export interface Correction {
    entity_type: "event" | "venue";
    entity_id: bigint;
    field: string;
    old_value: Json;
    new_value: Json;
    ai_value: Json;
    /** Whose value old_value is when no admin has corrected the field before. */
    origin: Origin;
}

/** The model's answer as Ingestion stored it in llm_call_logs.parsed. */
export type AiAnswer = Record<string, Json>;

interface FieldSource {
    origin: Origin;
    /** Key in AiAnswer. */
    ai?: string;
}

const ai = (key: string): FieldSource => ({ origin: "ai", ai: key });

const EVENT_FIELDS = {
    is_event: ai("is_event"),
    title: ai("title"),
    address_detail: ai("address_detail"),
    start_at: ai("start_date"),
    end_at: ai("end_date"),
    start_time_known: ai("start_time_known"),
    end_time_known: ai("end_time_known"),
    price_text: ai("price_text"),
    price_min: ai("price_min"),
    price_max: ai("price_max"),
    categories: ai("categories"),
    tags: ai("tags"),
    registration_url: ai("registration_url"),
    review_status: { origin: "system" }
} satisfies Record<string, FieldSource>;

const VENUE_FIELDS = {
    name: ai("venue_name"),
    name_th: ai("venue_name_th"),
    address_text: { origin: "geocoder" },
    lat: { origin: "geocoder" },
    lng: { origin: "geocoder" },
    // Never set by the pipeline.
    marker_icon: { origin: "admin" },
    radius_m: { origin: "admin" }
} satisfies Record<string, FieldSource>;

export type EventField = keyof typeof EVENT_FIELDS;
type VenueField = keyof typeof VENUE_FIELDS;

type EventValues = Record<EventField, unknown> & { id: bigint; venue: VenueName | null };
type VenueValues = Record<VenueField, unknown> & { id: bigint };
type VenueName = { id: bigint; name: string; name_th: string | null };

/** Bangkok time with its offset, the way the model's dates are stored. */
export function bangkokIso(instant: Date): string {
    return new Date(instant.getTime() + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";
}

const toJson = (value: unknown): Json => (value instanceof Date ? bangkokIso(value) : ((value ?? null) as Json));
const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

function diff(
    entity: Pick<Correction, "entity_type" | "entity_id">,
    fields: Record<string, FieldSource>,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    answer: AiAnswer | null
): Correction[] {
    return Object.entries(fields).flatMap(([field, source]) => {
        const [old_value, new_value] = [toJson(before[field]), toJson(after[field])];
        if (same(old_value, new_value)) return [];
        return [{ ...entity, field, old_value, new_value, ai_value: (source.ai && answer?.[source.ai]) ?? null, origin: source.origin }];
    });
}

const venueName = (venue: VenueName | null): Json => venue && { id: venue.id.toString(), name: venue.name, name_th: venue.name_th };

export function eventCorrections(before: EventValues, after: EventValues, answer: AiAnswer | null): Correction[] {
    const entity = { entity_type: "event", entity_id: before.id } as const;
    const corrections = diff(entity, EVENT_FIELDS, before, after, answer);
    if (before.venue?.id !== after.venue?.id) {
        corrections.push({
            ...entity,
            field: "venue_id",
            old_value: venueName(before.venue),
            new_value: venueName(after.venue),
            ai_value: answer?.venue_name ? { name: answer.venue_name, name_th: answer.venue_name_th ?? null } : null,
            origin: "ai"
        });
    }
    return corrections;
}

/** `answer` is the model's for the event being looked at, null when there is none. */
export function venueCorrections(before: VenueValues, after: VenueValues, answer: AiAnswer | null): Correction[] {
    return diff({ entity_type: "venue", entity_id: before.id }, VENUE_FIELDS, before, after, answer);
}

/** A time and whether it is known only make sense together, so correcting one settles both. */
const TOGETHER = [
    ["start_at", "start_time_known"],
    ["end_at", "end_time_known"]
];

/** events.edited_fields after these corrections. */
export function editedFields(current: string[], corrections: Correction[]): string[] {
    const fields = new Set([...current, ...corrections.filter((row) => row.entity_type === "event").map((row) => row.field)]);
    for (const pair of TOGETHER) {
        if (pair.some((field) => fields.has(field))) pair.forEach((field) => fields.add(field));
    }
    return [...fields];
}
