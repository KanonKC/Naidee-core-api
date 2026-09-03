import { z } from "zod";

const venueBulkUpdateItemSchema = z
    .object({
        id: z.union([z.string(), z.number()]),
        address_text: z.string().min(1).max(500).optional(),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional()
    })
    .strict()
    .refine((item) => item.address_text !== undefined || item.lat !== undefined || item.lng !== undefined, {
        message: "At least one of address_text, lat, lng must be provided"
    });

export const venueBulkUpdateSchema = z
    .object({
        data: z.array(venueBulkUpdateItemSchema).min(1).max(500)
    })
    .strict();

export type VenueBulkUpdateInput = z.infer<typeof venueBulkUpdateSchema>;
export type VenueBulkUpdateItem = z.infer<typeof venueBulkUpdateItemSchema>;
