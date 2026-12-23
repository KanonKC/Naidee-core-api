import { z } from "zod";

/**
 * The settings an admin may edit. Mirrors `Keys` in Ingestion-Service's
 * internal/config/overrides.go; a key missing there is ignored by the service,
 * so keep the two lists the same. Bootstrap values (DATABASE_URL, PORT,
 * ADMIN_API_KEY, CONFIG_ENCRYPTION_KEY, *_RUN_ON_STARTUP) stay env only.
 */
export type ConfigGroup = "instagram" | "llm" | "filter" | "batch" | "geocode" | "schedule" | "alert";

export interface ConfigKey {
    key: string;
    group: ConfigGroup;
    secret: boolean;
    label: string;
    schema: z.ZodType<string>;
}

const nonEmpty = z.string().trim().min(1, "must not be empty").max(4096);
const positiveInt = (max = 1_000_000) =>
    z.string().trim().regex(/^\d+$/, "must be a whole number").refine((v) => Number(v) >= 1 && Number(v) <= max, `must be between 1 and ${max}`);
const duration = z
    .string()
    .trim()
    .regex(/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/, "must be a duration like 30s, 5m or 2h");
const cron = z
    .string()
    .trim()
    .refine((v) => v.split(/\s+/).length === 5 || /^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(v), "must be a 5-field cron expression like */20 * * * *");
const url = z.string().trim().url("must be a URL");
const model = z.string().trim().regex(/^[a-z0-9][a-z0-9.\-]{2,100}$/, "must be a model id like claude-haiku-4-5");

export const CONFIG_KEYS: ConfigKey[] = [
    { key: "IG_ACCESS_TOKEN", group: "instagram", secret: true, label: "Instagram long-lived access token", schema: nonEmpty },
    { key: "IG_USER_ID", group: "instagram", secret: false, label: "Our IG Business account id", schema: z.string().trim().regex(/^\d+$/, "must be numeric") },
    { key: "IG_API_VERSION", group: "instagram", secret: false, label: "Graph API version", schema: z.string().trim().regex(/^v\d+\.\d+$/, "must look like v25.0") },
    { key: "IG_MEDIA_LIMIT", group: "instagram", secret: false, label: "Recent posts per account", schema: positiveInt(100) },

    { key: "ANTHROPIC_API_KEY", group: "llm", secret: true, label: "Anthropic API key", schema: nonEmpty },
    { key: "LLM_MODEL", group: "llm", secret: false, label: "Processing model", schema: model },
    { key: "LLM_MAX_TOKENS", group: "llm", secret: false, label: "Processing max tokens", schema: positiveInt(64_000) },
    { key: "LLM_POST_LIMIT", group: "llm", secret: false, label: "Posts per processing run", schema: positiveInt(100_000) },

    { key: "FILTER_LLM_MODEL", group: "filter", secret: false, label: "Filter model", schema: model },
    { key: "FILTER_LLM_MAX_TOKENS", group: "filter", secret: false, label: "Filter max tokens", schema: positiveInt(64_000) },
    { key: "FILTER_POST_LIMIT", group: "filter", secret: false, label: "Posts per filter run", schema: positiveInt(100_000) },

    { key: "BATCH_POLL_INTERVAL", group: "batch", secret: false, label: "Batch poll interval", schema: duration },
    { key: "BATCH_POLL_TIMEOUT", group: "batch", secret: false, label: "Batch poll timeout", schema: duration },

    { key: "GEOCODE_BASE_URL", group: "geocode", secret: false, label: "Nominatim base URL", schema: url },
    { key: "GEOCODE_USER_AGENT", group: "geocode", secret: false, label: "Nominatim User-Agent", schema: nonEmpty },
    { key: "GEOCODE_MIN_INTERVAL", group: "geocode", secret: false, label: "Min interval between geocodes", schema: duration },

    { key: "CRON_SCHEDULE", group: "schedule", secret: false, label: "Ingest schedule", schema: cron },
    { key: "FILTER_CRON_SCHEDULE", group: "schedule", secret: false, label: "Filter schedule", schema: cron },
    { key: "PROCESSING_CRON_SCHEDULE", group: "schedule", secret: false, label: "Process schedule", schema: cron },
    { key: "WORKER_CONCURRENCY", group: "schedule", secret: false, label: "Accounts fetched in parallel", schema: positiveInt(20) },

    { key: "GOOGLE_CHAT_WEBHOOK_URL", group: "alert", secret: true, label: "Google Chat alert webhook", schema: url }
];

export function findConfigKey(key: string): ConfigKey | undefined {
    return CONFIG_KEYS.find((entry) => entry.key === key);
}
