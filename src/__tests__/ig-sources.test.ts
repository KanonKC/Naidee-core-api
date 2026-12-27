import { test } from "node:test";
import assert from "node:assert/strict";
import { igSourceChanges, type IgSourceWithCount } from "@/repositories/ig-sources.repository";
import { IgSourcesService } from "@/services/ig-sources.service";
import { igSourceUpdateSchema, type IgSourceCreate, type IgSourceUpdate } from "@/schemas/ig-source.schema";

const now = new Date("2026-12-27T00:00:00Z");

test("a username is accepted as a handle or a profile link, and nothing else", () => {
    const username = (value: string) => igSourceUpdateSchema.safeParse({ username: value }).data?.username;
    for (const typed of ["bacc_bangkok", " @BACC_Bangkok ", "https://www.instagram.com/bacc_bangkok/?hl=th", "instagram.com/bacc_bangkok"]) {
        assert.equal(username(typed), "bacc_bangkok", typed);
    }
    for (const bad of ["", "@", "a b", "x){id}", "ร้านกาแฟ", "a".repeat(31)]) assert.equal(username(bad), undefined, bad);
});

test("turning on or renaming a source starts a new failure streak", () => {
    const off = { username: "a", is_active: false };
    const on = { username: "a", is_active: true };
    const fresh = { consecutive_failures: 0, last_error: null, updated_at: now };
    assert.deepEqual(igSourceChanges(off, { is_active: true }, now), { is_active: true, ...fresh });
    assert.deepEqual(igSourceChanges(on, { username: "b" }, now), { username: "b", ...fresh });
    assert.deepEqual(igSourceChanges(on, { username: "a", is_active: true }, now), { username: "a", is_active: true, updated_at: now });
    assert.deepEqual(igSourceChanges(on, { is_active: false }, now), { is_active: false, updated_at: now });
    assert.deepEqual(igSourceChanges(off, { display_name: null }, now), { display_name: null, updated_at: now });
});

test("update rejects sync state and bad ids before touching the database", async () => {
    const calls: [bigint, IgSourceUpdate][] = [];
    const row: IgSourceWithCount = {
        id: BigInt(7), username: "a", display_name: null, kind: "event", is_active: true, last_synced_at: null, last_error: null,
        consecutive_failures: 0, created_at: now, updated_at: now, _count: { raw_posts: 3 }
    };
    const service = new IgSourcesService({
        list: async () => [row],
        create: async () => row,
        update: async (id, update) => (calls.push([id, update]), row)
    });
    await assert.rejects(service.update("7", {}), /At least one/);
    await assert.rejects(service.update("7", { consecutive_failures: 0 }), /consecutive_failures/);
    await assert.rejects(service.update("x", { is_active: true }), /Invalid IG source id/);
    assert.equal(calls.length, 0);

    const updated = await service.update("7", { display_name: " A " });
    assert.deepEqual(calls, [[BigInt(7), { display_name: "A" }]]);
    assert.equal(updated.id, "7");
    assert.equal(updated.post_count, 3);
    assert.ok(!("_count" in updated));
});

test("create needs a username, defaults to active and refuses sync state", async () => {
    const created: IgSourceCreate[] = [];
    const service = new IgSourcesService({
        list: async () => [],
        create: async (source) => {
            created.push(source);
            return {
                id: BigInt(8), username: source.username, display_name: source.display_name ?? null, kind: source.kind, is_active: source.is_active, last_synced_at: null,
                last_error: null, consecutive_failures: 0, created_at: now, updated_at: now, _count: { raw_posts: 0 }
            };
        },
        update: async () => assert.fail("must not update")
    });
    await assert.rejects(service.create({ display_name: "A" }), /username is required/);
    await assert.rejects(service.create({ username: "a b" }), /a-z, 0-9/);
    await assert.rejects(service.create({ username: "a", consecutive_failures: 3 }), /consecutive_failures/);
    assert.equal(created.length, 0);

    const source = await service.create({ username: "@Museum.Siam" });
    assert.deepEqual(created, [{ username: "museum.siam", kind: "event", is_active: true }]);
    assert.equal(source.id, "8");

    await service.create({ username: "guinhungry", kind: "food" });
    assert.equal(created[1].kind, "food");
    await assert.rejects(service.create({ username: "a", kind: "music" }));
});
