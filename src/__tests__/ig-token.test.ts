import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import config from "@/config";
import winston from "@/libs/winston";
import { decryptValue } from "@/libs/secret-box";
import { AdminConfigService } from "@/services/admin-config.service";
import { IgTokenService } from "@/services/ig-token.service";
import { AppConfigRepository, StoredConfig } from "@/repositories/app-config.repository";

const SHORT = "EAAshort-token-value";
const LONG = "EAAlong-token-value";
const SECRET = "app-secret-value-123";
const ACTOR = "admin@example.com";
const SCOPES = ["instagram_basic", "instagram_manage_insights", "pages_read_engagement"];

const rows = new Map<string, StoredConfig>();
let requests: { url: URL; authorization: string | null }[] = [];
let respond: (url: URL) => { status: number; body: unknown };
let configs: AdminConfigService;
let service: IgTokenService;

beforeEach(() => {
    rows.clear();
    requests = [];
    config.configEncryptionKey = randomBytes(32).toString("base64");
    config.ingestionAdminApiKey = "k".repeat(32);
    config.metaAppId = "123";
    config.metaAppSecret = SECRET;
    configs = new AdminConfigService({
        all: async () => [...rows.values()],
        find: async (key: string) => rows.get(key) ?? null,
        set: async (row: StoredConfig) => void rows.set(row.key, { ...row, updated_at: new Date() }),
        recordReveal: async () => undefined
    } as unknown as AppConfigRepository);
    service = new IgTokenService(configs);
    respond = (url) =>
        url.pathname.endsWith("/debug_token")
            ? { status: 200, body: { data: { scopes: SCOPES } } }
            : { status: 200, body: { access_token: LONG, token_type: "bearer", expires_in: 5_184_000 } };
    mock.method(globalThis, "fetch", async (raw: string, init?: RequestInit) => {
        const url = new URL(raw);
        // Ingestion-Service, asked for IG_API_VERSION.
        if (url.hostname !== "graph.facebook.com") return new Response("{}", { status: 500 });
        requests.push({ url, authorization: new Headers(init?.headers).get("authorization") });
        const { status, body } = respond(url);
        return new Response(JSON.stringify(body), { status });
    });
});
afterEach(() => {
    mock.restoreAll();
    config.metaAppId = "";
    config.metaAppSecret = "";
});

const failsWith = (promise: Promise<unknown>, status: number, code: string) =>
    assert.rejects(promise, (error: { status?: number; message: string; details?: { code?: string } }) => {
        assert.equal(error.status, status);
        assert.equal(error.details?.code, code);
        assert.ok(!error.message.includes(SHORT) && !error.message.includes(SECRET), error.message);
        return true;
    });

test("exchanges the token, saves nothing and logs no secret", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) {
        mock.method(winston, level, ((...args: unknown[]) => void lines.push(JSON.stringify(args))) as never);
    }
    const before = Date.now();
    const result = await service.exchange({ token: ` ${SHORT}\n` }, ACTOR);

    assert.equal(result.access_token, LONG);
    assert.deepEqual(result.missing_permissions, []);
    const days = (new Date(result.expires_at!).getTime() - before) / 86_400_000;
    assert.ok(days >= 60 && days < 60.01);
    const { url } = requests[0];
    assert.equal(url.pathname, "/v25.0/oauth/access_token");
    assert.deepEqual(Object.fromEntries(url.searchParams), { grant_type: "fb_exchange_token", client_id: "123", client_secret: SECRET, fb_exchange_token: SHORT });
    assert.equal(rows.size, 0);
    assert.ok(lines.some((line) => line.includes("Instagram token exchanged")));
    for (const value of [SHORT, LONG, SECRET]) assert.ok(!lines.join("\n").includes(value));
});

test("the admin's app wins over env", async () => {
    await configs.set("META_APP_ID", { value: "999" }, ACTOR);
    await configs.set("META_APP_SECRET", { value: "from-admin-page" }, ACTOR);
    assert.equal(decryptValue(config.configEncryptionKey, rows.get("META_APP_SECRET")!.value_encrypted!), "from-admin-page");
    await service.exchange({ token: SHORT }, ACTOR);
    assert.equal(requests[0].url.searchParams.get("client_id"), "999");
    assert.equal(requests[0].url.searchParams.get("client_secret"), "from-admin-page");
    assert.equal(requests[1].authorization, "Bearer 999|from-admin-page");
});

test("says which permissions are missing, and still returns the token when it cannot check", async () => {
    const exchange = respond;
    respond = (url) => (url.pathname.endsWith("/debug_token") ? { status: 200, body: { data: { scopes: ["instagram_basic"] } } } : exchange(url));
    assert.deepEqual((await service.exchange({ token: SHORT }, ACTOR)).missing_permissions, ["instagram_manage_insights", "pages_read_engagement"]);
    respond = (url) => (url.pathname.endsWith("/debug_token") ? { status: 400, body: { error: {} } } : { status: 200, body: { access_token: LONG } });
    assert.deepEqual(await service.exchange({ token: SHORT }, ACTOR), { access_token: LONG, expires_at: null, missing_permissions: null });
});

test("failures say what to fix and never quote the token or the secret", async () => {
    respond = () => ({ status: 400, body: { error: { message: `Malformed access token ${SHORT}`, code: 190 } } });
    await failsWith(service.exchange({ token: SHORT }, ACTOR), 422, "meta_rejected");
    respond = () => ({ status: 500, body: null });
    await failsWith(service.exchange({ token: SHORT }, ACTOR), 503, "meta_unavailable");
    respond = () => {
        throw new TypeError(`fetch failed ${SECRET}`);
    };
    await failsWith(service.exchange({ token: SHORT }, ACTOR), 503, "meta_unavailable");
    await assert.rejects(service.exchange({}, ACTOR), (error: { status?: number }) => error.status === 400);

    config.metaAppSecret = "";
    requests = [];
    await failsWith(service.exchange({ token: SHORT }, ACTOR), 422, "meta_app_not_configured");
    assert.equal(requests.length, 0);
});

test("the app secret from env is masked in the list and revealed without Ingestion-Service", async () => {
    const list = await configs.list();
    const entry = list.keys.find((key) => key.key === "META_APP_SECRET")!;
    assert.equal(entry.env_value, "••••-123");
    assert.equal(entry.env_source, "env");
    assert.ok(!JSON.stringify(list).includes(SECRET));
    assert.equal((await configs.reveal("META_APP_SECRET", { source: "default" }, ACTOR)).value, SECRET);
    config.metaAppSecret = "";
    assert.equal((await configs.list()).keys.find((key) => key.key === "META_APP_SECRET")!.env_source, "unset");
    await assert.rejects(configs.reveal("META_APP_SECRET", { source: "default" }, ACTOR), (error: { status?: number }) => error.status === 404);
});
