import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import config from "@/config";
import winston from "@/libs/winston";
import { encryptValue } from "@/libs/secret-box";
import { liveConfig } from "@/libs/live-config";
import { getMapConfig } from "@/controllers/map-config.controller";
import { requireDayTrip } from "@/middleware/day-trip-enabled";
import { AdminConfigService } from "@/services/admin-config.service";
import { AppConfigRepository, StoredConfig } from "@/repositories/app-config.repository";

const SECRET = "sk-ant-admin-value-1234";
const ENV_SECRET = "sk-ant-env-value-5678";
const ACTOR = "admin@example.com";

class FakeRepository {
    rows = new Map<string, StoredConfig>();
    audits: { action: string; key: string; actor?: string | null; fingerprint?: string }[] = [];
    failAudit = false;

    async all() {
        return [...this.rows.values()];
    }
    async find(key: string) {
        return this.rows.get(key) ?? null;
    }
    async set(row: Omit<StoredConfig, "updated_at">, fingerprint: string) {
        this.rows.set(row.key, { ...row, updated_at: new Date() });
        this.audits.push({ action: "set", key: row.key, actor: row.updated_by, fingerprint });
    }
    async reset(key: string, actor: string | null) {
        this.audits.push({ action: "reset", key, actor });
        return this.rows.delete(key);
    }
    async recordReveal(key: string, source: string, actor: string, fingerprint: string) {
        if (this.failAudit) throw new Error("audit table is down");
        this.audits.push({ action: `reveal:${source}`, key, actor, fingerprint });
    }
}

let repository: FakeRepository;
let service: AdminConfigService;
let respond: (path: string) => { status: number; body: unknown };

beforeEach(() => {
    config.configEncryptionKey = randomBytes(32).toString("base64");
    config.ingestionAdminApiKey = "k".repeat(32);
    repository = new FakeRepository();
    service = new AdminConfigService(repository as unknown as AppConfigRepository);
    respond = () => ({ status: 500, body: null });
    mock.method(globalThis, "fetch", async (url: string) => {
        const { status, body } = respond(new URL(url).pathname);
        return new Response(JSON.stringify(body), { status });
    });
});
afterEach(() => {
    mock.restoreAll();
    liveConfig.nearTransitWalkMin = config.nearTransitWalkMin;
    liveConfig.venueIconSizePx = config.venueIconSizePx;
});

function storeSecret(key = "ANTHROPIC_API_KEY") {
    repository.rows.set(key, {
        key, value: null, value_encrypted: encryptValue(config.configEncryptionKey, SECRET), is_secret: true, updated_at: new Date(), updated_by: ACTOR
    });
}

const status = (keys: object[]) => ({ status: 200, body: { keys, problems: [] } });

test("reveal returns the admin secret, audits it, and logs no value", async () => {
    storeSecret();
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) {
        mock.method(winston, level, ((...args: unknown[]) => void lines.push(JSON.stringify(args))) as never);
    }

    const result = await service.reveal("ANTHROPIC_API_KEY", { source: "admin" }, ACTOR);

    assert.deepEqual(result, { key: "ANTHROPIC_API_KEY", source: "admin", value: SECRET });
    assert.equal(repository.audits.length, 1);
    assert.equal(repository.audits[0].action, "reveal:admin");
    assert.equal(repository.audits[0].actor, ACTOR);
    assert.ok(!JSON.stringify(repository.audits).includes(SECRET));
    assert.ok(lines.some((line) => line.includes("Admin secret revealed")));
    assert.ok(!lines.join("\n").includes(SECRET));
});

test("reveal of the default gets the env value from Ingestion-Service, encrypted", async () => {
    storeSecret();
    respond = (path) => {
        assert.equal(path, "/api/v1/admin/config/secrets/ANTHROPIC_API_KEY/sealed");
        return { status: 200, body: { set: true, sealed: encryptValue(config.configEncryptionKey, ENV_SECRET) } };
    };
    const result = await service.reveal("ANTHROPIC_API_KEY", { source: "default" }, ACTOR);
    assert.equal(result.value, ENV_SECRET);
    assert.equal(repository.audits[0].action, "reveal:default");
});

test("reveal refuses what it cannot account for", async () => {
    storeSecret();
    const rejects = (promise: Promise<unknown>, code: number) => assert.rejects(promise, (error: { status?: number }) => error.status === code);

    await rejects(service.reveal("ANTHROPIC_API_KEY", { source: "admin" }, undefined), 400);
    await rejects(service.reveal("LLM_MODEL", { source: "admin" }, ACTOR), 400);
    await rejects(service.reveal("CONFIG_ENCRYPTION_KEY", { source: "default" }, ACTOR), 404);
    await rejects(service.reveal("ANTHROPIC_API_KEY", {}, ACTOR), 400);
    await rejects(service.reveal("IG_ACCESS_TOKEN", { source: "admin" }, ACTOR), 404);
    respond = () => ({ status: 200, body: { set: false, sealed: "" } });
    await rejects(service.reveal("TYPESAFE_API_KEY", { source: "default" }, ACTOR), 404);
    assert.equal(repository.audits.length, 0);

    // No audit row, no value.
    repository.failAudit = true;
    await assert.rejects(service.reveal("ANTHROPIC_API_KEY", { source: "admin" }, ACTOR), /audit table is down/);

    config.configEncryptionKey = randomBytes(32).toString("base64");
    await rejects(service.reveal("ANTHROPIC_API_KEY", { source: "admin" }, ACTOR), 422);
});

test("list shows the default next to the admin value, and never a secret", async () => {
    storeSecret();
    repository.rows.set("LLM_MODEL", { key: "LLM_MODEL", value: "claude-sonnet-5-5", value_encrypted: null, is_secret: false, updated_at: new Date(), updated_by: ACTOR });
    respond = () =>
        status([
            { key: "ANTHROPIC_API_KEY", source: "admin", env_source: "env", value: "••••1234", env_value: "••••5678" },
            { key: "LLM_MODEL", source: "env", env_source: "env", value: "claude-haiku-4-5", env_value: "claude-haiku-4-5" },
            { key: "IG_MEDIA_LIMIT", source: "default", env_source: "default", value: "25", env_value: "25" }
        ]);

    const list = await service.list();
    const entry = (key: string) => list.keys.find((candidate) => candidate.key === key)!;

    assert.ok(!JSON.stringify(list).includes(SECRET));
    assert.equal(entry("ANTHROPIC_API_KEY").value, "••••1234");
    assert.equal(entry("ANTHROPIC_API_KEY").env_value, "••••5678");
    assert.equal(entry("ANTHROPIC_API_KEY").pending, false);
    assert.equal(entry("LLM_MODEL").pending, true, "saved, but the service still runs the default");
    assert.equal(entry("IG_MEDIA_LIMIT").source, "default");
    assert.equal(entry("FILTER_PROVIDER").supported, false, "an older Ingestion-Service does not know the key");
    assert.equal(entry("NEAR_TRANSIT_WALK_MIN").supported, true);
    assert.equal(entry("NEAR_TRANSIT_WALK_MIN").env_value, String(config.nearTransitWalkMin));
});

test("a core-api setting applies at once without Ingestion-Service", async () => {
    respond = () => assert.fail("must not call Ingestion-Service");
    const before = liveConfig.nearTransitWalkMin;

    assert.equal((await service.set("NEAR_TRANSIT_WALK_MIN", { value: "17" }, ACTOR)).state, "applied");
    assert.equal(liveConfig.nearTransitWalkMin, 17);
    await service.reset("NEAR_TRANSIT_WALK_MIN", ACTOR);
    assert.equal(liveConfig.nearTransitWalkMin, before);
});

test("the IG profile batch size follows the admin value", async () => {
    assert.equal(liveConfig.igProfileBatchSize, 10);
    assert.equal((await service.set("IG_PROFILE_BATCH_SIZE", { value: "5" }, ACTOR)).state, "applied");
    assert.equal(liveConfig.igProfileBatchSize, 5);
    await service.reset("IG_PROFILE_BATCH_SIZE", ACTOR);
    assert.equal(liveConfig.igProfileBatchSize, 10);
});

test("the public map config follows the admin icon size and exposes nothing else", async () => {
    const read = () => {
        let body: unknown;
        getMapConfig({} as never, { json: (value: unknown) => void (body = value) } as never);
        return body;
    };
    assert.deepEqual(read(), { data: { venue_icon_size_px: config.venueIconSizePx, day_trip_enabled: true } });

    assert.equal((await service.set("VENUE_ICON_SIZE_PX", { value: "48" }, ACTOR)).state, "applied");
    assert.deepEqual(read(), { data: { venue_icon_size_px: 48, day_trip_enabled: true } });
    assert.equal(liveConfig.nearTransitWalkMin, config.nearTransitWalkMin);

    await service.reset("VENUE_ICON_SIZE_PX", ACTOR);
    assert.deepEqual(read(), { data: { venue_icon_size_px: config.venueIconSizePx, day_trip_enabled: true } });
});

test("an admin turns Day Trip off and on: the public config and the API follow", async () => {
    const read = () => {
        let body: { data: { day_trip_enabled: boolean } } | undefined;
        getMapConfig({} as never, { json: (value: never) => void (body = value) } as never);
        return body!.data.day_trip_enabled;
    };
    const gate = () => {
        let passed: unknown = "not called";
        requireDayTrip({} as never, {} as never, (error?: unknown) => void (passed = error ?? null));
        return passed;
    };
    assert.equal(read(), true);
    assert.equal(gate(), null);

    assert.equal((await service.set("DAY_TRIP_ENABLED", { value: "false" }, ACTOR)).state, "applied");
    assert.equal(read(), false);
    assert.equal((gate() as { status: number }).status, 503);

    await assert.rejects(service.set("DAY_TRIP_ENABLED", { value: "maybe" }, ACTOR));
    await service.reset("DAY_TRIP_ENABLED", ACTOR);
    assert.equal(read(), true);
    assert.equal(gate(), null);
});

test("a change Ingestion-Service rejects is rolled back", async () => {
    respond = () => ({ status: 422, body: { error: "TYPESAFE_API_KEY is required" } });
    await assert.rejects(service.set("FILTER_PROVIDER", { value: "jev" }, ACTOR), /TYPESAFE_API_KEY is required/);
    assert.equal(repository.rows.has("FILTER_PROVIDER"), false);
});

test("a failed check never quotes the secret back", async () => {
    mock.method(globalThis, "fetch", async () => {
        throw new TypeError("Failed to parse URL from https://chat.example/secret-token");
    });
    const result = await service.test("GOOGLE_CHAT_WEBHOOK_URL", { value: "https://chat.example/secret-token" });
    assert.equal(result.ok, false);
    assert.ok(!result.message.includes("secret-token"));
});
