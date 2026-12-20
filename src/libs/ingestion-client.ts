import config from "@/config";
import { BadGatewayError } from "@/errors";

export interface IngestionResponse<T = unknown> {
    status: number;
    body: T;
}

/**
 * Calls Ingestion-Service's admin routes on the internal network. Every call
 * carries its own admin key, and the acting admin's email in x-admin-actor so
 * runs record who started them.
 */
export async function callIngestion<T = unknown>(
    method: "GET" | "POST",
    path: string,
    actor?: string,
    timeoutMs = 10_000
): Promise<IngestionResponse<T>> {
    if (!config.ingestionAdminApiKey) {
        throw new BadGatewayError("INGESTION_ADMIN_API_KEY is not set on core-api");
    }

    const headers: Record<string, string> = { "x-api-key": config.ingestionAdminApiKey };
    if (actor) headers["x-admin-actor"] = actor;

    let response: Response;
    try {
        response = await fetch(`${config.ingestionBaseUrl}${path}`, {
            method,
            headers,
            signal: AbortSignal.timeout(timeoutMs)
        });
    } catch (error) {
        throw new BadGatewayError(`Ingestion-Service unreachable: ${(error as Error).message}`);
    }

    const text = await response.text();
    let body: unknown = text;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
        // keep the text
    }

    if (response.status === 401) {
        throw new BadGatewayError("Ingestion-Service rejected INGESTION_ADMIN_API_KEY");
    }
    if (response.status === 404) {
        throw new BadGatewayError("Ingestion-Service admin routes are off (its ADMIN_API_KEY is empty) or out of date");
    }
    return { status: response.status, body: body as T };
}
