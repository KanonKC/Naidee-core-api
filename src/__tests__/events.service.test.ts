import { test } from "node:test";
import assert from "node:assert/strict";
import { liveConfig } from "@/libs/live-config";
import { EventsService } from "@/services/events.service";
import { EventsRepository } from "@/repositories/events.repository";

const match = (name: string, line: string, walk_min: number) => ({ walk_min, distance_m: walk_min * 80, station: { name, name_th: null, line } });

function serviceWith(transit: ReturnType<typeof match>[] | null) {
    const event = {
        id: BigInt(1),
        categories: [],
        tags: [],
        venue: transit && { id: BigInt(2), name: "BACC", name_th: null, transit },
        raw_post: { source: { username: "naidee" } }
    };
    return new EventsService({ findById: async () => event } as unknown as EventsRepository);
}

test("event detail lists every station within the near threshold, closest first", async () => {
    const { venue } = await serviceWith([
        match("National Stadium", "BTS Silom Line", 2),
        match("Siam", "BTS Silom Line", 8),
        match("Siam", "BTS Sukhumvit Line", liveConfig.nearTransitWalkMin),
        match("Ratchathewi", "BTS Sukhumvit Line", liveConfig.nearTransitWalkMin + 1)
    ]).getById("1");

    assert.deepEqual(
        venue!.nearby_stations.map((s) => `${s.name} / ${s.line}`),
        ["National Stadium / BTS Silom Line", "Siam / BTS Silom Line", "Siam / BTS Sukhumvit Line"]
    );
    assert.deepEqual(venue!.nearest_station, { name: "National Stadium", name_th: null, line: "BTS Silom Line", walk_min: 2 });
});

test("a venue with only a far station has none nearby, and an event may have no venue", async () => {
    const { venue } = await serviceWith([match("Khlong San", "Gold Line", liveConfig.nearTransitWalkMin + 5)]).getById("1");
    assert.deepEqual(venue!.nearby_stations, []);
    assert.equal(venue!.near_transit, false);
    assert.equal((await serviceWith(null).getById("1")).venue, null);
});

test("the picture is our own copy first, and never a reel's video file", async () => {
    const pictureOf = async (raw_post: object) => {
        const event = { id: BigInt(1), categories: [], tags: [], venue: null, raw_post: { source: { username: "naidee" }, ...raw_post } };
        return (await new EventsService({ findById: async () => event } as unknown as EventsRepository).getById("1")).thumbnail_url;
    };
    const reel = { media_type: "VIDEO", media_url: "ig/v.mp4", thumbnail_url: "ig/t.jpg", image_url: null };
    assert.equal(await pictureOf({ ...reel, image_url: "ours/1.jpg" }), "ours/1.jpg");
    assert.equal(await pictureOf(reel), "ig/t.jpg");
    assert.equal(await pictureOf({ ...reel, thumbnail_url: null }), null);
    assert.equal(await pictureOf({ media_type: "IMAGE", media_url: "ig/p.jpg", thumbnail_url: null, image_url: null }), "ig/p.jpg");
});
