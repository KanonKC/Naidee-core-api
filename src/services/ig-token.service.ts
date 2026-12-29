import { z } from "zod";
import { BadRequestError, TError } from "@/errors";
import { AdminConfigService } from "@/services/admin-config.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.SERVICE);

const TIMEOUT_MS = 10_000;

/** What Business Discovery, the call Ingestion-Service makes, needs from a token. */
const REQUIRED_PERMISSIONS = ["instagram_basic", "instagram_manage_insights", "pages_read_engagement"];

const exchangeSchema = z.object({ token: z.string().trim().min(1).max(4096) }).strict();

interface MetaError {
    error?: { message?: string; code?: number };
}

export interface ExchangedToken {
    access_token: string;
    /** null when Meta did not say. */
    expires_at: string | null;
    /** Required permissions the token lacks, null when they could not be checked. */
    missing_permissions: string[] | null;
}

function failure(status: number, message: string, details: Record<string, unknown>) {
    return new TError({ status, message, details });
}

/**
 * Turns a short-lived token from Graph API Explorer into a long-lived one (about
 * 60 days). It runs here because it needs the app secret. Nothing is saved: the
 * admin decides whether to copy the token or put it into use.
 */
export class IgTokenService {
    constructor(private readonly configs: Pick<AdminConfigService, "ownValue" | "currentValue"> = new AdminConfigService()) {}

    async exchange(body: unknown, actor: string | undefined): Promise<ExchangedToken> {
        const parsed = exchangeSchema.safeParse(body);
        if (!parsed.success) throw new BadRequestError("body must be { token: string }");
        const { token } = parsed.data;

        const [appId, appSecret, version] = await Promise.all([
            this.configs.ownValue("META_APP_ID"),
            this.configs.ownValue("META_APP_SECRET"),
            this.configs.currentValue("IG_API_VERSION", "v25.0")
        ]);
        if (!appId || !appSecret) {
            throw failure(422, "META_APP_ID and META_APP_SECRET must be set first", { code: "meta_app_not_configured" });
        }

        const base = `https://graph.facebook.com/${version}`;
        const query = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: token });

        let res: Response;
        try {
            res = await fetch(`${base}/oauth/access_token?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        } catch {
            // Not the error itself: it can quote the URL, which holds the secret.
            throw failure(503, "Could not reach Meta", { code: "meta_unavailable" });
        }
        const json = (await res.json().catch(() => null)) as ({ access_token?: string; expires_in?: number } & MetaError) | null;

        if (!json?.access_token) {
            if (res.status >= 500 || !json?.error) throw failure(503, `Meta answered ${res.status}`, { code: "meta_unavailable" });
            // Meta can quote a malformed token back.
            const message = (json.error.message ?? "no reason given").split(token).join("[token]").split(appSecret).join("[secret]");
            throw failure(422, `Meta rejected the exchange: ${message}`, { code: "meta_rejected", meta_code: json.error.code ?? null });
        }

        const expiresAt = json.expires_in ? new Date(Date.now() + json.expires_in * 1000).toISOString() : null;
        const missing = await this.missingPermissions(base, json.access_token, `${appId}|${appSecret}`);
        logger.setContext("igToken.exchange", { silent: true }).info({ message: "Instagram token exchanged", data: { actor, expires_at: expiresAt, missing_permissions: missing } });
        return { access_token: json.access_token, expires_at: expiresAt, missing_permissions: missing };
    }

    /** A help, not a gate: the exchange has already worked, so a failure here only means "not checked". */
    private async missingPermissions(base: string, token: string, appToken: string): Promise<string[] | null> {
        try {
            const res = await fetch(`${base}/debug_token?${new URLSearchParams({ input_token: token })}`, {
                headers: { Authorization: `Bearer ${appToken}` },
                signal: AbortSignal.timeout(TIMEOUT_MS)
            });
            const json = (await res.json()) as { data?: { scopes?: string[] } };
            const scopes = json.data?.scopes;
            return res.ok && scopes ? REQUIRED_PERMISSIONS.filter((permission) => !scopes.includes(permission)) : null;
        } catch {
            return null;
        }
    }
}
