import { z } from "zod";
import { FOOD_CATEGORIES } from "@/libs/food";

const text = (max: number) => z.string().trim().min(1).max(max);
const price = z.number().int().min(0).max(1_000_000).nullable();

export const foodPlaceUpdateSchema = z
    .object({
        name: text(255).optional(),
        name_th: text(255).nullable().optional(),
        branch: text(255).nullable().optional(),
        address_text: text(500).nullable().optional(),
        /** Both numbers place the pin, both null remove it. */
        lat: z.number().min(-90).max(90).nullable().optional(),
        lng: z.number().min(-180).max(180).nullable().optional(),
        in_bangkok: z.boolean().optional(),
        categories: z
            .array(z.enum(FOOD_CATEGORIES))
            .max(FOOD_CATEGORIES.length)
            .refine((ids) => new Set(ids).size === ids.length, { message: "categories has duplicates" })
            .optional(),
        price_min: price.optional(),
        price_max: price.optional(),
        price_text: text(255).nullable().optional(),
        is_hidden: z.boolean().optional()
    })
    .strict()
    .refine((body) => Object.values(body).some((value) => value !== undefined), { message: "Nothing to update" })
    .refine((body) => (body.lat === undefined) === (body.lng === undefined) && (body.lat === null) === (body.lng === null), {
        message: "lat and lng must be sent together"
    })
    .refine((body) => body.price_min == null || body.price_max == null || body.price_min <= body.price_max, { message: "price_min must not be above price_max" });

const placeId = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,18}$/, "must be a food place id"));

export const foodPlaceMergeSchema = z
    .object({ target_id: placeId, source_id: placeId })
    .strict()
    .refine((body) => body.target_id !== body.source_id, { message: "A place cannot be merged into itself" });

export type FoodPlaceUpdate = z.infer<typeof foodPlaceUpdateSchema>;
