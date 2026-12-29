import { z } from "zod";
import config from "@/config";
import { BadRequestError, InternalServerError, NotFoundError, UnprocessableEntityError } from "@/errors";
import { callIngestion } from "@/libs/ingestion-client";
import { decryptValue, encryptValue, fingerprint, isValidEncryptionKey, mask } from "@/libs/secret-box";
import { CONFIG_GROUPS, CONFIG_KEYS, ConfigKey, findConfigKey } from "@/admin/config-keys";
import { envDefault, envValue, refreshLiveConfig } from "@/libs/live-config";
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

const revealSchema = z.object({ source: z.enum(["admin", "default"]) }).strict();
const setSchema = z.object({ value: z.string().max(4096) }).strict();

export type ApplyState = "applied" | "pending";

export class AdminConfigService {
    constructor(private readonly repository = new AppConfigRepository()) {}

    /**
     * Every editable key with where its value comes from. "admin" rows come from
     * our own table; env/default come from Ingestion-Service, the only process
     * that can see its environment (core-api answers for its own keys). Secrets
     * are masked on both sides.
     *
     * The env value, or the code default when env has none, is the key's
     * default: what applies without an admin value.
     */
    async list() {
        const [rows, status] = await Promise.all([this.repository.all(), this.ingestionStatus()]);
        const byKey = new Map(rows.map((row) => [row.key, row]));
        const remote = new Map((status.ok ? status.body.keys : []).map((key) => [key.key, key]));

        return {
            groups: CONFIG_GROUPS,
            keys: CONFIG_KEYS.map((entry) => {
                const row = byKey.get(entry.key);
                const own = entry.owner === "core-api";
                const live = own ? envDefault(entry.key) : remote.get(entry.key);
                // Saved here but not (yet) what the service runs with: a reload
                // failed, or the row was rejected (see problems).
                const pending = Boolean(row) && !own && status.ok && remote.get(entry.key)?.source !== "admin";
                const adminValue = row ? this.displayValue(entry, row) : null;
                return {
                    key: entry.key,
                    group: entry.group,
                    label: entry.label,
                    description: entry.description,
                    note: entry.note ?? null,
                    used_in: entry.used_in,
                    type: entry.type,
                    options: entry.options ?? null,
                    unit: entry.unit ?? null,
                    apply: entry.apply,
                    allow_empty: entry.allow_empty,
                    secret: entry.secret,
                    // false when the running Ingestion-Service is older than this
                    // catalog and would ignore the key.
                    supported: own || !status.ok || remote.has(entry.key),
                    source: row ? "admin" : live?.env_source ?? null,
                    value: row ? adminValue : live?.env_value ?? null,
                    env_source: live?.env_source ?? null,
                    env_value: live?.env_value ?? null,
                    pending,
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

        const state = await this.apply(entry, previous, actor);
        logger.setContext("adminConfig.set", { silent: true }).info({ message: "Admin config saved", data: { key: entry.key, actor, state } });
        return { key: entry.key, state };
    }

    async reset(key: string, actor: string | undefined) {
        const entry = this.requireKey(key);
        const previous = await this.repository.find(entry.key);
        if (!previous) return { key: entry.key, state: "applied" as ApplyState };

        await this.repository.reset(entry.key, actor ?? null);
        const state = await this.apply(entry, previous, actor);
        logger.setContext("adminConfig.reset", { silent: true }).info({ message: "Admin config reset to env", data: { key: entry.key, actor, state } });
        return { key: entry.key, state };
    }

    /**
     * One secret in full, for an admin who asked for it: the admin value, or the
     * default behind it. The audit row is written first, so a value is never
     * shown without a record of who saw it. Never log the result.
     */
    async reveal(key: string, body: unknown, actor: string | undefined) {
        const entry = this.requireKey(key);
        if (!entry.secret) throw new BadRequestError(`${entry.key} is not a secret`);
        const parsed = revealSchema.safeParse(body);
        if (!parsed.success) throw new BadRequestError('body must be { source: "admin" | "default" }');
        if (!actor) throw new BadRequestError("x-admin-actor is required to reveal a secret");
        const { source } = parsed.data;

        let value: string;
        if (source === "default" && entry.owner === "core-api") {
            value = envValue(entry.key);
        } else {
            const sealed = source === "admin" ? (await this.repository.find(entry.key))?.value_encrypted : await this.sealedDefault(entry.key, actor);
            value = sealed ? this.unseal(sealed) : "";
        }
        if (!value) throw new NotFoundError(`${entry.key} has no ${source} value`);

        await this.repository.recordReveal(entry.key, source, actor, fingerprint(value));
        logger.setContext("adminConfig.reveal", { silent: true }).info({ message: "Admin secret revealed", data: { key: entry.key, source, actor } });
        return { key: entry.key, source, value };
    }

    /** The value in force of a setting core-api owns, secrets in full. Server-side use only; "" when unset. */
    async ownValue(key: "META_APP_ID" | "META_APP_SECRET"): Promise<string> {
        const row = await this.repository.find(key);
        if (row?.value_encrypted) return this.unseal(row.value_encrypted);
        return row?.value || envValue(key);
    }

    private unseal(sealed: string): string {
        try {
            return decryptValue(config.configEncryptionKey, sealed);
        } catch {
            throw new UnprocessableEntityError("Cannot decrypt the value: CONFIG_ENCRYPTION_KEY is missing, or differs from the one it was saved with");
        }
    }

    /** The env value, which only Ingestion-Service can see. It crosses the network encrypted. */
    private async sealedDefault(key: string, actor: string): Promise<string | null> {
        const res = await callIngestion<{ set?: boolean; sealed?: string; error?: string }>("POST", `/api/v1/admin/config/secrets/${key}/sealed`, actor);
        if (res.status !== 200) throw new UnprocessableEntityError(`Ingestion-Service could not hand over the value: ${res.body?.error ?? `answered ${res.status}`}`);
        return res.body.set && res.body.sealed ? res.body.sealed : null;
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

        try {
            return await this.probe(entry, value);
        } catch {
            // Not the error itself: fetch quotes the URL it was given, and a
            // webhook URL is a secret.
            return { ok: false, message: "Could not reach the service to check the value" };
        }
    }

    private async probe(entry: ConfigKey, value: string): Promise<{ ok: boolean; message: string }> {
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
            case "TYPESAFE_API_KEY": {
                const [baseUrl, model] = await Promise.all([
                    this.currentValue("TYPESAFE_BASE_URL", "https://api.typesafe.ai"),
                    this.currentValue("FILTER_JEV_MODEL", "jev-1.16.0")
                ]);
                // No free endpoint to ask, so this is the smallest real question.
                const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/systemone`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ model, state: { text: "test" }, questions: { ok: { type: "noul", instructions: "This is a test" } } }),
                    signal: AbortSignal.timeout(10_000)
                });
                return res.ok ? { ok: true, message: `TypeSafe accepted the key (${model})` } : { ok: false, message: `TypeSafe rejected the request (HTTP ${res.status})` };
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

    /** The value in force of a setting that is not a secret. */
    async currentValue(key: string, fallback: string): Promise<string> {
        const row = await this.repository.find(key);
        if (row?.value) return row.value;
        const status = await this.ingestionStatus();
        return (status.ok && status.body.keys.find((entry) => entry.key === key)?.value) || fallback;
    }

    /** Puts a saved or removed override into force, in whichever service reads it. */
    private async apply(entry: ConfigKey, previous: StoredConfig | null, actor: string | undefined): Promise<ApplyState> {
        if (entry.owner === "core-api") {
            await refreshLiveConfig(this.repository);
            return "applied";
        }
        return this.reload(entry.key, previous, actor);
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
