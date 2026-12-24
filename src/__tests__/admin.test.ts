import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decryptValue, encryptValue, fingerprint, mask } from "@/libs/secret-box";
import { CONFIG_GROUPS, CONFIG_KEYS, findConfigKey } from "@/admin/config-keys";
import { serializeRun } from "@/services/admin-pipeline.service";

const key = randomBytes(32).toString("base64");

test("secrets round-trip and never decrypt with another key", () => {
    const sealed = encryptValue(key, "EAAG-token-ทดสอบ");
    assert.ok(sealed.startsWith("v1:"));
    assert.equal(decryptValue(key, sealed), "EAAG-token-ทดสอบ");
    assert.throws(() => decryptValue(randomBytes(32).toString("base64"), sealed));
    assert.notEqual(encryptValue(key, "same"), encryptValue(key, "same"), "nonce must be random");
});

test("mask and fingerprint never reveal the value", () => {
    assert.equal(mask("sk-ant-api03-abcd1234"), "••••1234");
    assert.equal(mask("short"), "••••");
    assert.equal(mask(""), "");
    assert.equal(fingerprint("x").length, 8);
});

test("catalog matches what Ingestion-Service accepts", () => {
    // Keep in step with Keys in internal/config/overrides.go.
    assert.deepEqual(
        CONFIG_KEYS.filter((entry) => entry.owner === "ingestion").map((entry) => entry.key).sort(),
        [
            "IG_ACCESS_TOKEN", "IG_USER_ID", "IG_API_VERSION", "IG_MEDIA_LIMIT",
            "ANTHROPIC_API_KEY", "LLM_MODEL", "LLM_MAX_TOKENS", "LLM_POST_LIMIT",
            "FILTER_LLM_MODEL", "FILTER_LLM_MAX_TOKENS", "FILTER_POST_LIMIT",
            "FILTER_PROVIDER", "TYPESAFE_API_KEY", "TYPESAFE_BASE_URL",
            "FILTER_JEV_MODEL", "FILTER_JEV_THRESHOLD", "FILTER_JEV_CONCURRENCY", "FILTER_JEV_REQUEST_TIMEOUT", "FILTER_JEV_MAX_RETRIES",
            "BATCH_POLL_INTERVAL", "BATCH_POLL_TIMEOUT",
            "GEOCODE_BASE_URL", "GEOCODE_USER_AGENT", "GEOCODE_MIN_INTERVAL",
            "TRANSIT_OVERPASS_URL", "TRANSIT_STATION_REFRESH_INTERVAL", "OSRM_BASE_URL",
            "TRANSIT_MAX_WALK_MIN", "TRANSIT_STATIONS_PER_VENUE", "TRANSIT_VENUE_BATCH",
            "CRON_SCHEDULE", "FILTER_CRON_SCHEDULE", "PROCESSING_CRON_SCHEDULE", "WORKER_CONCURRENCY",
            "RUN_ON_STARTUP", "FILTER_RUN_ON_STARTUP", "PROCESSING_RUN_ON_STARTUP",
            "GOOGLE_CHAT_WEBHOOK_URL",
            "LLM_LOG_RETENTION_DAYS", "CONFIG_REFRESH_INTERVAL"
        ].sort()
    );
    // Read by core-api itself; Ingestion-Service skips these rows (foreignKeys).
    assert.deepEqual(CONFIG_KEYS.filter((entry) => entry.owner === "core-api").map((entry) => entry.key), ["NEAR_TRANSIT_WALK_MIN"]);
    for (const key of ["DATABASE_URL", "PORT", "ENV", "HTTP_BIND_ADDRESS", "ADMIN_API_KEY", "INGESTION_ADMIN_API_KEY", "CONFIG_ENCRYPTION_KEY"]) {
        assert.equal(findConfigKey(key), undefined, `${key} must stay env only`);
    }
});

test("every setting explains itself", () => {
    const groups = new Set(CONFIG_GROUPS.map((group) => group.id));
    for (const entry of CONFIG_KEYS) {
        assert.ok(entry.description.length > 20, `${entry.key} needs a description`);
        assert.ok(entry.used_in.length > 0, `${entry.key} needs to say where it is used`);
        assert.ok(groups.has(entry.group), `${entry.key} is in an unlisted group`);
        assert.equal(entry.type === "select", Boolean(entry.options), `${entry.key} options`);
    }
});

test("value validation", () => {
    const check = (k: string, v: string) => findConfigKey(k)!.schema.safeParse(v).success;
    assert.ok(check("IG_API_VERSION", "v25.0"));
    assert.ok(!check("IG_API_VERSION", "25"));
    assert.ok(check("BATCH_POLL_TIMEOUT", "2h"));
    assert.ok(check("BATCH_POLL_TIMEOUT", "1h30m"));
    assert.ok(!check("BATCH_POLL_TIMEOUT", "2 hours"));
    assert.ok(check("CRON_SCHEDULE", "*/20 * * * *"));
    assert.ok(!check("CRON_SCHEDULE", "*/20 * * *"));
    assert.ok(!check("LLM_MAX_TOKENS", "0"));
    assert.ok(!check("ANTHROPIC_API_KEY", "   "));
    assert.ok(check("FILTER_PROVIDER", "jev"));
    assert.ok(!check("FILTER_PROVIDER", "openai"));
    assert.ok(check("FILTER_JEV_THRESHOLD", "0.35"));
    assert.ok(!check("FILTER_JEV_THRESHOLD", "0.0"));
    assert.ok(!check("FILTER_JEV_THRESHOLD", "1"));
    assert.ok(check("FILTER_JEV_MAX_RETRIES", "0"));
    assert.ok(check("OSRM_BASE_URL", ""));
    assert.ok(check("OSRM_BASE_URL", "http://osrm:5000"));
    assert.ok(!check("OSRM_BASE_URL", "osrm"));
    assert.ok(!check("TRANSIT_OVERPASS_URL", ""));
    assert.ok(!check("GEOCODE_BASE_URL", "javascript:alert(1)"));
    assert.ok(!check("TRANSIT_STATION_REFRESH_INTERVAL", "30m"));
    assert.ok(check("RUN_ON_STARTUP", "true"));
    assert.ok(!check("RUN_ON_STARTUP", "yes"));
    assert.ok(check("LLM_LOG_RETENTION_DAYS", "0"));
    assert.ok(!check("CONFIG_REFRESH_INTERVAL", "1s"));
});

test("open runs past their limit are stale", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    const base = { id: BigInt(1), trigger: "cron", triggered_by: null, error: null, batch_id: null, counters: {}, finished_at: null };
    const fresh = serializeRun({ ...base, step: "ingestion", status: "running", started_at: new Date(now - 60_000) }, now);
    const stuck = serializeRun({ ...base, step: "ingestion", status: "running", started_at: new Date(now - 20 * 60_000) }, now);
    const polling = serializeRun({ ...base, step: "filter", status: "polling", started_at: new Date(now - 60 * 60_000) }, now);
    assert.equal(fresh.stale, false);
    assert.equal(stuck.stale, true);
    assert.equal(polling.stale, false);
    assert.equal(stuck.open, true);
});
