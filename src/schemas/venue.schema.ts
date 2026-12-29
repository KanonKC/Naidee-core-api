import { z } from "zod";

export const venueBulkUpdateItemSchema = z
    .object({
        id: z.union([z.string(), z.number()]),
        name: z.string().min(1).max(255).optional(),
        name_th: z.string().min(1).max(255).nullable().optional(),
        address_text: z.string().min(1).max(500).nullable().optional(),
        lat: z.number().min(-90).max(90).nullable().optional(),
        lng: z.number().min(-180).max(180).nullable().optional(),
        marker_icon: z
            .string()
            .min(1)
            .max(255)
            .regex(/^[a-z0-9-]+\.(png|webp)$/, "marker_icon must be a filename like river-city.png")
            .nullable()
            .optional(),
        /** Metres. null goes back to VENUE_DEFAULT_RADIUS_M. */
        radius_m: z.number().int().min(1).max(5000).nullable().optional()
    })
    .strict()
    .refine(
        (item) =>
            item.name !== undefined ||
            item.name_th !== undefined ||
            item.address_text !== undefined ||
            item.lat !== undefined ||
            item.lng !== undefined ||
            item.marker_icon !== undefined ||
            item.radius_m !== undefined,
        { message: "At least one of name, name_th, address_text, lat, lng, marker_icon, radius_m must be provided" }
    );

export const venueBulkUpdateSchema = z
    .object({
        data: z.array(venueBulkUpdateItemSchema).min(1).max(500)
    })
    .strict();

const venueId = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,18}$/, "must be a venue id"));

export const venueMergeSchema = z
    .object({
        target_id: venueId,
        source_ids: z.array(venueId).min(1).max(100)
    })
    .strict()
    .refine((body) => !body.source_ids.includes(body.target_id), { message: "A venue cannot be merged into itself" })
    .refine((body) => new Set(body.source_ids).size === body.source_ids.length, { message: "source_ids has duplicates" });

export type VenueBulkUpdateInput = z.infer<typeof venueBulkUpdateSchema>;
export type VenueBulkUpdateItem = z.infer<typeof venueBulkUpdateItemSchema>;
