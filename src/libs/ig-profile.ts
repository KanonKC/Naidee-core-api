import { BadGatewayError, TError } from "@/errors";
import { callIngestion, type IngestionResponse } from "@/libs/ingestion-client";
import type { IgProfile } from "@/schemas/ig-source.schema";

type Answer = { name?: string | null; profile_image_url?: string | null; code?: string; message?: string } | null;

/** Ingestion gives itself 12 seconds and must answer first, so its reason is the one shown. */
const TIMEOUT_MS = 16_000;

/**
 * Looks an account up on Instagram. Ingestion-Service does it: it holds the
 * token, and copies the picture to our storage on the way.
 */
export async function fetchIgProfile(username: string, actor?: string): Promise<IgProfile> {
    const path = `/api/v1/admin/instagram/profile?username=${encodeURIComponent(username)}`;
    return toIgProfile(username, await callIngestion<Answer>("POST", path, actor, TIMEOUT_MS));
}

export function toIgProfile(username: string, { status, body }: IngestionResponse<Answer>): IgProfile {
    if (status === 200 && body) {
        return { username, display_name: body.name ?? null, profile_image_url: body.profile_image_url ?? null };
    }
    if ((status === 422 || status === 503) && body?.code) {
        const message = status === 422 ? `@${username} was not found on Instagram, or is not a Business or Creator account` : `Could not ask Instagram: ${body.message ?? body.code}`;
        throw new TError({ message, status, details: { code: body.code } });
    }
    throw new BadGatewayError(`Ingestion-Service answered ${status}`);
}
