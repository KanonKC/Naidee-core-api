import { test } from "node:test";
import assert from "node:assert/strict";
import { igSourceChanges, type IgSourceWithCount } from "@/repositories/ig-sources.repository";
import { IgSourcesService } from "@/services/ig-sources.service";
import { toIgProfile } from "@/libs/ig-profile";
import { ConflictError, TError } from "@/errors";
import { igSourceUpdateSchema } from "@/schemas/ig-source.schema";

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
    assert.deepEqual(igSourceChanges(off, { display_name: null, username: "a" }, now), { display_name: null, username: "a", updated_at: now });
});

const row: IgSourceWithCount = {
    id: BigInt(7), username: "a", display_name: "Old", profile_image_url: "old.jpg", kind: "event", is_active: true, last_synced_at: null, last_error: null,
    consecutive_failures: 0, created_at: now, updated_at: now, _count: { raw_posts: 3 }
};

/** A service over one stored row. `writes` is what reached the database, `asked` what was looked up on Instagram. */
function setup({ taken = "", image = "new.jpg" as string | null } = {}) {
    const writes: unknown[] = [];
    const asked: string[] = [];
    const service = new IgSourcesService(
        {
            list: async () => [row],
            get: async () => row,
            assertUsernameFree: async (username) => {
                if (username === taken) throw new ConflictError("taken");
            },
            create: async (source) => (writes.push(source), { ...row, ...source }),
            update: async (id, update) => (writes.push([id, update]), { ...row, ...(update as object) })
        },
        async (username) => {
            asked.push(username);
            if (username === "ghost") throw new TError({ message: "no", status: 422 });
            return { username, display_name: `Name of ${username}`, profile_image_url: image };
        }
    );
    return { service, writes, asked };
}

test("create takes a username alone and gets the rest from Instagram", async () => {
    const { service, writes, asked } = setup({ taken: "dup" });
    await assert.rejects(service.create({}), /username is required/);
    await assert.rejects(service.create({ username: "a b" }), /a-z, 0-9/);
    await assert.rejects(service.create({ username: "a", display_name: "Mine" }), /display_name/);
    await assert.rejects(service.create({ username: "a", consecutive_failures: 3 }), /consecutive_failures/);
    await assert.rejects(service.create({ username: "a", kind: "music" }));
    await assert.rejects(service.create({ username: "dup" }), /taken/);
    assert.deepEqual(asked, []);
    await assert.rejects(service.create({ username: "ghost" }), { status: 422 });
    assert.deepEqual(writes, []);

    const source = await service.create({ username: "@Museum.Siam" });
    assert.deepEqual(writes, [{ username: "museum.siam", kind: "event", is_active: true, display_name: "Name of museum.siam", profile_image_url: "new.jpg" }]);
    assert.equal(source.id, "7");
    assert.equal(source.post_count, 3);
    assert.ok(!("_count" in source));
    await service.create({ username: "guinhungry", kind: "food", is_active: false });
    assert.deepEqual(writes[1], { username: "guinhungry", kind: "food", is_active: false, display_name: "Name of guinhungry", profile_image_url: "new.jpg" });
});

test("update looks an account up only when the username changes", async () => {
    const { service, writes, asked } = setup();
    await assert.rejects(service.update("7", {}), /At least one/);
    await assert.rejects(service.update("7", { display_name: "A" }), /display_name/);
    await assert.rejects(service.update("7", { consecutive_failures: 0 }), /consecutive_failures/);
    await assert.rejects(service.update("x", { is_active: true }), /Invalid IG source id/);

    await service.update("7", { is_active: false });
    await service.update("7", { username: "a" });
    assert.deepEqual(asked, []);
    await assert.rejects(service.update("7", { username: "ghost" }), { status: 422 });
    assert.equal(writes.length, 2);
    await service.update("7", { username: "b" });
    assert.deepEqual(writes[2], [BigInt(7), { username: "b", display_name: "Name of b", profile_image_url: "new.jpg" }]);
});

test("refreshing a profile keeps the old picture when the new one could not be copied", async () => {
    const fresh = setup();
    await fresh.service.refreshProfile("7");
    assert.deepEqual(fresh.writes, [[BigInt(7), { display_name: "Name of a", profile_image_url: "new.jpg" }]]);
    const { service, writes } = setup({ image: null });
    await service.refreshProfile("7");
    assert.deepEqual(writes, [[BigInt(7), { display_name: "Name of a", profile_image_url: "old.jpg" }]]);
});

test("ingestion's answer becomes a profile, or an error that says why", () => {
    const found = { username: "Bacc", name: "BACC", profile_image_url: null };
    assert.deepEqual(toIgProfile("bacc", { status: 200, body: found }), { username: "bacc", display_name: "BACC", profile_image_url: null });
    for (const [status, code] of [[422, "ig_account_not_found"], [503, "ig_token_rejected"]] as const) {
        assert.throws(() => toIgProfile("bacc", { status, body: { code, message: "m" } }), { status, details: { code } });
    }
    assert.throws(() => toIgProfile("bacc", { status: 500, body: null }), { status: 502 });
});
