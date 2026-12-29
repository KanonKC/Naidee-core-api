import { test } from "node:test";
import assert from "node:assert/strict";
import { TError } from "@/errors";
import { refreshAll } from "@/scripts/refresh-ig-profiles";

const source = (id: string) => ({ id, username: `u${id}`, display_name: "Old", profile_image_url: null });
const failure = (status: number, code?: string) => new TError({ message: "m", status, details: code ? { code } : undefined });

async function run(errors: Record<string, Error>) {
    const asked: string[] = [];
    const result = await refreshAll(
        ["1", "2", "3"].map(source),
        async (id) => {
            asked.push(id);
            if (errors[id]) throw errors[id];
            return { ...source(id), display_name: "New", profile_image_url: id === "3" ? null : "a.jpg" };
        },
        0,
        () => {}
    );
    return { asked, result };
}

test("one account that is gone does not stop the others", async () => {
    for (const error of [failure(422, "ig_account_not_found"), failure(503, "ig_unavailable")]) {
        assert.deepEqual((await run({ "1": error })).result, { updated: 2, without_picture: 1, failed: 1, not_tried: 0 });
    }
});

test("what would fail for every account stops the run", async () => {
    for (const error of [failure(503, "ig_token_rejected"), failure(503, "ig_rate_limited"), failure(502), new Error("database down")]) {
        const { asked, result } = await run({ "2": error });
        assert.deepEqual(asked, ["1", "2"]);
        assert.deepEqual(result, { updated: 1, without_picture: 0, failed: 1, not_tried: 1 });
    }
});
