import { z } from "zod";
import config from "@/config";
import { BadRequestError, InternalServerError, NotFoundError, UnprocessableEntityError } from "@/errors";
import { callIngestion } from "@/libs/ingestion-client";
import { decryptValue, encryptValue, fingerprint, isValidEncryptionKey, mask } from "@/libs/secret-box";
import { CONFIG_KEYS, ConfigKey, findConfigKey } from "@/admin/config-keys";
import { AppConfigRepository, StoredConfig } from "@/repositories/app-config.repository";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.SERVICE);

interface IngestionKeyStatus {
    key: string;
    source: "admin" | "env" | "default" | "unset";
    env_source: "env" | "default" | "unset";
    value: string;
    env_value: string;
}

interface IngestionConfigStatus {
    keys: IngestionKeyStatus[];
    problems: string[];
}

const setSchema = z.object({ value: z.string().max(4096) }).strict();

export type ApplyState = "applied" | "pending";

export class AdminConfigService {
    constructor(private readonly repository = new AppConfigRepository()) {}

    /**
     * Every editable key with where its value comes from. "admin" rows come from
     * our own table; env/default come from Ingestion-Service, the only process
     * that can see its environment. Secrets are masked on both sides.
     */
    async list() {
        const [rows, status] = await Promise.all([this.repository.all(), this.ingestionStatus()]);
        const byKey = new Map(rows.map((row) => [row.key, row]));
        const remote = new Map((status.ok ? status.body.keys : []).map((key) => [key.key, key]));

        return {
            keys: CONFIG_KEYS.map((entry) => {
                const row = byKey.get(entry.key);
                const live = remote.get(entry.key);
                const adminValue = row ? this.displayValue(entry, row) : null;
                return {
                    key: entry.key,
                    group: entry.group,
                    label: entry.label,
                    secret: entry.secret,
                    source: row ? "admin" : live?.env_source ?? null,
                    value: row ? adminValue : live?.env_value ?? null,
                    env_source: live?.env_source ?? null,
                    env_value: live?.env_value ?? null,
                    // Saved here but not (yet) what the service runs with: a reload
                    // failed, or the row was rejected (see problems).
                    pending: Boolean(row) && status.ok && live?.source !== "admin",
                    updated_at: row?.updated_at.toISOString() ?? null,
                    updated_by: row?.updated_by ?? null
                };
            }),
            problems: status.ok ? status.body.problems : [],
            ingestion_reachable: status.ok,
            ingestion_error: status.ok ? null : status.error,
            encryption_ready: isValidEncryptionKey(config.configEncryptionKey)
        };
    }

    async set(key: string, body: unknown, actor: string | undefined) {
        const entry = this.requireKey(key);
        const parsedBody = setSchema.safeParse(body);
        if (!parsedBody.success) throw new BadRequestError("body must be { value: string }");
        const parsed = entry.schema.safeParse(parsedBody.data.value);
        if (!parsed.success) throw new BadRequestError(`${entry.key} ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
        const value = parsed.data;

        if (entry.secret && !isValidEncryptionKey(config.configEncryptionKey)) {
            throw new InternalServerError("CONFIG_ENCRYPTION_KEY is not set on core-api, secrets cannot be saved");
        }

        const previous = await this.repository.find(entry.key);
        await this.repository.set(
            {
                key: entry.key,
                value: entry.secret ? null : value,
                value_encrypted: entry.secret ? encryptValue(config.configEncryptionKey, value) : null,
                is_secret: entry.secret,
                updated_by: actor ?? null
            },
            fingerprint(value)
        );

        const state = await this.reload(entry.key, previous, actor);
        logger.setContext("adminConfig.set", { silent: true }).info({ message: "Admin config saved", data: { key: entry.key, actor, state } });
        return { key: entry.key, state };
    }

    async reset(key: string, actor: string | undefined) {
        const entry = this.requireKey(key);
        const previous = await this.repository.find(entry.key);
        if (!previous) return { key: entry.key, state: "applied" as ApplyState };

        await this.repository.reset(entry.key, actor ?? null);
        const state = await this.reload(entry.key, previous, actor);
        logger.setContext("adminConfig.reset", { silent: true }).info({ message: "Admin config reset to env", data: { key: entry.key, actor, state } });
        return { key: entry.key, state };
    }

    /**
     * Checks a candidate value against the real service before it is saved, so
     * a typo in a token is caught here instead of at 3am. Never echoes the value.
     */
    async test(key: string, body: unknown) {
        const entry = this.requireKey(key);
        const parsedBody = setSchema.safeParse(body);
        if (!parsedBody.success) throw new BadRequestError("body must be { value: string }");
        const value = parsedBody.data.value.trim();

        switch (entry.key) {
            case "IG_ACCESS_TOKEN": {
                const version = await this.currentValue("IG_API_VERSION", "v25.0");
                const res = await fetch(`https://graph.facebook.com/${version}/me?fields=id,name`, {
                    headers: { Authorization: `Bearer ${value}` },
                    signal: AbortSignal.timeout(10_000)
                });
                const json = (await res.json().catch(() => ({}))) as { id?: string; name?: string; error?: { message?: string; code?: number } };
                return res.ok
                    ? { ok: true, message: `Token works for ${json.name ?? "account"} (${json.id})` }
                    : { ok: false, message: `Graph API rejected the token: ${json.error?.message ?? res.status} (code ${json.error?.code ?? "?"})` };
            }
            case "ANTHROPIC_API_KEY": {
                const res = await fetch("https://api.anthropic.com/v1/models?limit=1", {
                    headers: { "x-api-key": value, "anthropic-version": "2023-06-01" },
                    signal: AbortSignal.timeout(10_000)
                });
                return res.ok ? { ok: true, message: "Anthropic accepted the key" } : { ok: false, message: `Anthropic rejected the key (HTTP ${res.status})` };
            }
            case "GOOGLE_CHAT_WEBHOOK_URL": {
                const res = await fetch(value, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: "[Naidee admin] Test message: this webhook works." }),
                    signal: AbortSignal.timeout(10_000)
                });
                return res.ok ? { ok: true, message: "Test message sent to Google Chat" } : { ok: false, message: `Google Chat answered HTTP ${res.status}` };
            }
            default: {
                const parsed = entry.schema.safeParse(value);
                return parsed.success ? { ok: true, message: "Value is well formed" } : { ok: false, message: parsed.error.issues.map((issue) => issue.message).join("; ") };
            }
        }
    }

    async audit(limit = 100) {
        const rows = await this.repository.audit(limit);
        return rows.map((row) => ({ ...row, id: row.id.toString(), at: row.at.toISOString() }));
    }

    private requireKey(key: string): ConfigKey {
        const entry = findConfigKey(key);
        if (!entry) throw new NotFoundError(`${key} is not an editable setting`);
        return entry;
    }

    private displayValue(entry: ConfigKey, row: StoredConfig): string | null {
        if (!entry.secret) return row.value;
        if (!row.value_encrypted) return null;
        try {
            return mask(decryptValue(config.configEncryptionKey, row.value_encrypted));
        } catch {
            return "(cannot decrypt: check CONFIG_ENCRYPTION_KEY)";
        }
    }

    private async currentValue(key: string, fallback: string): Promise<string> {
        const row = await this.repository.find(key);
        if (row?.value) return row.value;
        const status = await this.ingestionStatus();
        return (status.ok && status.body.keys.find((entry) => entry.key === key)?.value) || fallback;
    }

    /**
     * Asks Ingestion-Service to apply the change now. If it rejects the merged
     * configuration, the previous row is put back so the table never holds a
     * value the service refuses (which would also be skipped at its next boot)
     * and the admin gets the reason. If the service is unreachable the change
     * stays saved and applies at its next refresh.
     */
    private async reload(key: string, previous: StoredConfig | null, actor: string | undefined): Promise<ApplyState> {
        let res;
        try {
            res = await callIngestion<{ error?: string }>("POST", "/api/v1/admin/config/reload", actor);
        } catch {
            return "pending";
        }
        if (res.status === 200) return "applied";
        if (res.status === 422) {
            if (previous) {
                await this.repository.set(
                    { key, value: previous.value, value_encrypted: previous.value_encrypted, is_secret: previous.is_secret, updated_by: previous.updated_by },
                    "rollback"
                );
            } else {
                await this.repository.reset(key, actor ?? null);
            }
            throw new UnprocessableEntityError(`Ingestion-Service rejected the change, nothing was applied: ${res.body?.error ?? "invalid configuration"}`);
        }
        return "pending";
    }

    private async ingestionStatus(): Promise<{ ok: true; body: IngestionConfigStatus } | { ok: false; error: string }> {
        try {
            const res = await callIngestion<IngestionConfigStatus>("GET", "/api/v1/admin/config/status");
            return res.status === 200 ? { ok: true, body: res.body } : { ok: false, error: `answered ${res.status}` };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        }
    }
}
