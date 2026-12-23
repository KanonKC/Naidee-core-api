import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decryptValue, encryptValue, fingerprint, mask } from "@/libs/secret-box";
import { CONFIG_KEYS, findConfigKey } from "@/admin/config-keys";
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
        CONFIG_KEYS.map((entry) => entry.key),
        [
            "IG_ACCESS_TOKEN", "IG_USER_ID", "IG_API_VERSION", "IG_MEDIA_LIMIT",
            "ANTHROPIC_API_KEY", "LLM_MODEL", "LLM_MAX_TOKENS", "LLM_POST_LIMIT",
            "FILTER_LLM_MODEL", "FILTER_LLM_MAX_TOKENS", "FILTER_POST_LIMIT",
            "BATCH_POLL_INTERVAL", "BATCH_POLL_TIMEOUT",
            "GEOCODE_BASE_URL", "GEOCODE_USER_AGENT", "GEOCODE_MIN_INTERVAL",
            "CRON_SCHEDULE", "FILTER_CRON_SCHEDULE", "PROCESSING_CRON_SCHEDULE", "WORKER_CONCURRENCY",
            "GOOGLE_CHAT_WEBHOOK_URL"
        ]
    );
    assert.equal(findConfigKey("DATABASE_URL"), undefined);
    assert.equal(findConfigKey("ADMIN_API_KEY"), undefined);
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
