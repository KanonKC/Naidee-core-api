import { z } from "zod";
import { venueBulkUpdateItemSchema } from "@/schemas/venue.schema";

/** The ids the extraction prompt may answer with. */
const EVENT_CATEGORIES = ["music", "art", "workshop", "market", "film", "talk"] as const;

const id = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,18}$/, "must be an id")).transform(BigInt);
const text = (max: number) => z.string().trim().min(1).max(max).nullable();
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable();
const price = z.number().int().min(0).max(1_000_000).nullable();
const reportIds = z.array(id).max(1000);

export const reportCreateSchema = z.object({ topic: z.enum(["venue", "event"]) }).strict();

const eventUpdateSchema = z
    .object({
        is_event: z.boolean(),
        title: text(500),
        address_detail: text(500),
        start_at: instant,
        end_at: instant,
        start_time_known: z.boolean(),
        end_time_known: z.boolean(),
        price_text: text(500),
        price_min: price,
        price_max: price,
        /** The first one is the main one. */
        categories: z.array(z.enum(EVENT_CATEGORIES)).refine((list) => new Set(list).size === list.length, "categories has duplicates"),
        tags: z.array(z.string().trim().min(1).max(100)).max(50),
        /** The site opens it in the browser, so nothing but a web link. */
        registration_url: z.url({ protocol: /^https?$/ }).max(2000).nullable(),
        review_status: z.enum(["pending", "approved", "rejected", "auto_published"]),
        venue_id: id.nullable()
    })
    .partial()
    .strict();

const newVenueSchema = z
    .object({
        name: z.string().trim().min(1).max(255),
        name_th: text(255).default(null),
        address_text: text(500).default(null),
        lat: z.number().min(-90).max(90).nullable().default(null),
        lng: z.number().min(-180).max(180).nullable().default(null)
    })
    .strict()
    .refine((venue) => (venue.lat === null) === (venue.lng === null), "lat and lng go together");

export const eventCorrectionSchema = z
    .object({
        event: eventUpdateSchema.default({}),
        venue: venueBulkUpdateItemSchema.optional(),
        new_venue: newVenueSchema.optional(),
        note: z.string().trim().max(2000).optional(),
        report_ids: reportIds.default([])
    })
    .strict()
    .refine((body) => !body.new_venue || (body.event.venue_id === undefined && !body.venue), "new_venue cannot be combined with venue or event.venue_id");

export const reportDismissSchema = z.object({ report_ids: reportIds.min(1) }).strict();

export type EventUpdate = z.infer<typeof eventUpdateSchema>;
export type EventCorrection = z.infer<typeof eventCorrectionSchema>;
