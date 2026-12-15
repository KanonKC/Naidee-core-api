import { z } from "zod";

const venueBulkUpdateItemSchema = z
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
            .optional()
    })
    .strict()
    .refine(
        (item) =>
            item.name !== undefined ||
            item.name_th !== undefined ||
            item.address_text !== undefined ||
            item.lat !== undefined ||
            item.lng !== undefined ||
            item.marker_icon !== undefined,
        { message: "At least one of name, name_th, address_text, lat, lng, marker_icon must be provided" }
    );

export const venueBulkUpdateSchema = z
    .object({
        data: z.array(venueBulkUpdateItemSchema).min(1).max(500)
    })
    .strict();

export type VenueBulkUpdateInput = z.infer<typeof venueBulkUpdateSchema>;
export type VenueBulkUpdateItem = z.infer<typeof venueBulkUpdateItemSchema>;
