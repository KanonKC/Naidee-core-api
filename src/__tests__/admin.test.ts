import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decryptValue, encryptValue, fingerprint, mask } from "@/libs/secret-box";
import { CONFIG_GROUPS, CONFIG_KEYS, findConfigKey } from "@/admin/config-keys";
import { AdminPipelineService, serializeRun } from "@/services/admin-pipeline.service";
import { AdminRunsRepository, RunRow, Step } from "@/repositories/admin-runs.repository";
import config from "@/config";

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
            "GEOCODE_BASE_URL", "GEOCODE_USER_AGENT", "GEOCODE_MIN_INTERVAL", "VENUE_DEFAULT_RADIUS_M",
            "TRANSIT_OVERPASS_URL", "TRANSIT_STATION_REFRESH_INTERVAL", "OSRM_BASE_URL",
            "TRANSIT_MAX_WALK_MIN", "TRANSIT_STATIONS_PER_VENUE", "TRANSIT_VENUE_BATCH",
            "SUPABASE_URL", "SUPABASE_SECRET_KEY",
            "CRON_SCHEDULE", "FILTER_CRON_SCHEDULE", "PROCESSING_CRON_SCHEDULE", "WORKER_CONCURRENCY",
            "RUN_ON_STARTUP", "FILTER_RUN_ON_STARTUP", "PROCESSING_RUN_ON_STARTUP",
            "GOOGLE_CHAT_WEBHOOK_URL",
            "LLM_LOG_RETENTION_DAYS", "CONFIG_REFRESH_INTERVAL"
        ].sort()
    );
    // Read by core-api itself; Ingestion-Service skips these rows (foreignKeys).
    assert.deepEqual(CONFIG_KEYS.filter((entry) => entry.owner === "core-api").map((entry) => entry.key).sort(), ["DAY_TRIP_ENABLED", "IG_PROFILE_BATCH_SIZE", "META_APP_ID", "META_APP_SECRET", "NEAR_TRANSIT_WALK_MIN", "VENUE_ICON_SIZE_PX"]);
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
    assert.ok(check("IG_PROFILE_BATCH_SIZE", "10"));
    for (const bad of ["0", "51", "2.5", ""]) assert.ok(!check("IG_PROFILE_BATCH_SIZE", bad), bad);
    assert.ok(check("VENUE_ICON_SIZE_PX", "32"));
    for (const bad of ["15", "129", "32.5", "32px", ""]) assert.ok(!check("VENUE_ICON_SIZE_PX", bad), bad);
    assert.ok(check("VENUE_DEFAULT_RADIUS_M", "10"));
    assert.ok(!check("VENUE_DEFAULT_RADIUS_M", "501"));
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
    const base = { id: BigInt(1), trigger: "cron", triggered_by: null, error: null, batch_id: null, router: null, counters: {}, finished_at: null };
    const fresh = serializeRun({ ...base, step: "ingestion", status: "running", started_at: new Date(now - 60_000) }, now);
    const stuck = serializeRun({ ...base, step: "ingestion", status: "running", started_at: new Date(now - 20 * 60_000) }, now);
    const polling = serializeRun({ ...base, step: "filter", status: "polling", started_at: new Date(now - 60 * 60_000) }, now);
    assert.equal(fresh.stale, false);
    assert.equal(stuck.stale, true);
    assert.equal(polling.stale, false);
    assert.equal(stuck.open, true);
});

function stubIngestion(status: number, body: unknown) {
    const calls: string[] = [];
    const original = { fetch: globalThis.fetch, key: config.ingestionAdminApiKey };
    config.ingestionAdminApiKey = "test-key";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method} ${new URL(String(url)).pathname}${new URL(String(url)).search}`);
        return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return {
        calls,
        restore() {
            globalThis.fetch = original.fetch;
            config.ingestionAdminApiKey = original.key;
        }
    };
}

test("transit and walking have their own triggers and Run all never calls them", async () => {
    const service = new AdminPipelineService({} as AdminRunsRepository);
    const ingestion = stubIngestion(202, { run_id: 7, status: "started" });
    try {
        const transit = await service.trigger("transit", {}, "admin@example.com");
        assert.deepEqual(transit, { httpStatus: 202, body: { status: "started", step: "transit", run_id: "7" } });
        await service.trigger("walking", {}, "admin@example.com");
        await service.trigger("all", {}, "admin@example.com");
        assert.deepEqual(ingestion.calls, ["POST /api/v1/admin/transit/trigger", "POST /api/v1/admin/walking/trigger", "POST /api/v1/admin/pipeline/run-all"]);

        await service.trigger("food", { limit: 500 }, "admin@example.com");
        assert.equal(ingestion.calls.pop(), "POST /api/v1/admin/food/trigger?limit=500");

        await assert.rejects(service.trigger("walking", { limit: 5 }, undefined), /does not take a limit/);
        await assert.rejects(service.trigger("transit", { limit: 5 }, undefined), /does not take a limit/);
        assert.equal(ingestion.calls.length, 3, "a refused trigger must not reach ingestion");
    } finally {
        ingestion.restore();
    }
});

test("summary keeps transit and walking apart from the three pipeline steps", async () => {
    const run = (step: Step): RunRow => ({
        step, id: BigInt(1), status: step === "transit" ? "running" : "completed", trigger: "manual", triggered_by: null,
        started_at: new Date(), finished_at: null, error: null, batch_id: null, router: step === "walking" ? "osrm" : null, counters: {}
    });
    const runs = {
        latest: async (step: Step) => run(step),
        latestOpen: async (step: Step) => (step === "transit" ? run(step) : null),
        backlog: async () => ({ awaiting_filter: 0, awaiting_processing: 0 }),
        transitState: async () => ({ stations: 210, refreshed_at: new Date("2026-12-24T00:00:00Z"), venues_pending: 12 }),
        foodState: async () => ({ sources: ["guinhungry"], awaiting_posts: 3, places_visible: 29, places_to_review: 4 })
    } as unknown as AdminRunsRepository;
    const token = { state: "unusable", reason: "rejected", code: 190, message: "expired", since: null, checked_at: null };
    const ingestion = stubIngestion(200, { run_all_in_progress: false, steps: {}, instagram_token: token });
    try {
        const summary = await new AdminPipelineService(runs).summary();
        assert.deepEqual(summary.steps.map((entry) => entry.step), ["ingestion", "filter", "processing"]);
        assert.equal(summary.transit.open?.step, "transit");
        assert.equal(summary.walking.latest?.router, "osrm");
        assert.equal(summary.walking.open, null);
        assert.equal(summary.food.latest?.step, "food");
        assert.equal(summary.food.places_to_review, 4);
        assert.equal(summary.transit.stations, 210);
        assert.equal(summary.transit.refreshed_at, "2026-12-24T00:00:00.000Z");
        assert.equal(summary.transit.venues_pending, 12);
        assert.equal(summary.ingestion_reachable, true);
        assert.deepEqual(summary.instagram_token, token);
    } finally {
        ingestion.restore();
    }
});
