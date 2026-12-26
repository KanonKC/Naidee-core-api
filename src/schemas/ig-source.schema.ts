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

export const igSourceUpdateSchema = z
    .object({
        // Ingestion puts the username into a Graph API field expression as is,
        // so nothing outside Instagram's own character set may be stored.
        username: z
            .string()
            .max(255)
            .transform(normalizeIgUsername)
            .pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, "username may only have a-z, 0-9, dots and underscores, up to 30 characters"))
            .optional(),
        display_name: z.string().trim().min(1).max(255).nullable().optional(),
        is_active: z.boolean().optional()
    })
    .strict()
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
        message: "At least one of username, display_name, is_active must be provided"
    });

export type IgSourceUpdate = z.infer<typeof igSourceUpdateSchema>;
