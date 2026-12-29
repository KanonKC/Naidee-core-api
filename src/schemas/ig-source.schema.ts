import { z } from "zod";

/** "@Name", "https://www.instagram.com/name/" and "name" are all the account "name". */
export function normalizeIgUsername(value: string): string {
    return value
        .trim()
        .replace(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i, "")
        .replace(/[/?#].*$/, "")
        .replace(/^@/, "")
        .toLowerCase();
}

// Ingestion puts the username into a Graph API field expression as is,
// so nothing outside Instagram's own character set may be stored.
const username = z
    .string("username is required")
    .max(255)
    .transform(normalizeIgUsername)
    .pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, "username may only have a-z, 0-9, dots and underscores, up to 30 characters"));

/** event: posts become events. food: posts become places on the food map. */
const kind = z.enum(["event", "food"]);

// The name and picture are not accepted: they are read from Instagram.
export const igSourceCreateSchema = z
    .object({
        username,
        kind: kind.default("event"),
        is_active: z.boolean().default(true)
    })
    .strict();

export const igSourceUpdateSchema = z
    .object({
        username: username.optional(),
        kind: kind.optional(),
        is_active: z.boolean().optional()
    })
    .strict()
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
        message: "At least one of username, kind, is_active must be provided"
    });

export type IgSourceCreate = z.infer<typeof igSourceCreateSchema>;
export type IgSourceUpdate = z.infer<typeof igSourceUpdateSchema>;

/** What an account shows about itself on Instagram. */
export interface IgProfile {
    username: string;
    display_name: string | null;
    profile_image_url: string | null;
}
