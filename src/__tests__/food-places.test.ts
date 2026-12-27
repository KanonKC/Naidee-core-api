import { test } from "node:test";
import assert from "node:assert/strict";
import { foodPlaceChanges, type FoodPlaceDetail, type StickerVenue } from "@/repositories/food-places.repository";
import { foodPlaceUpdateSchema } from "@/schemas/food-place.schema";
import { findStickerVenue, FoodPlacesService, serializeFoodPlace, serializeFoodPlaceDetail } from "@/services/food-places.service";

const now = new Date("2026-12-27T00:00:00Z");

const station = (name: string, walkMin: number) => ({
    place_id: BigInt(1), station_id: BigInt(walkMin), walk_min: walkMin, distance_m: walkMin * 80,
    station: { id: BigInt(walkMin), osm_id: BigInt(1), name, name_th: null, line: "BTS Sukhumvit Line", lat: 0, lng: 0, refreshed_at: now }
});

const place: FoodPlaceDetail = {
    id: BigInt(1), name: "After You", name_th: "อาฟเตอร์ ยู", branch: "ทองหล่อ 13", name_key: "afteryou", branch_key: "ทองหล่อ13",
    place_queries: ["ซอยทองหล่อ 13"], address_text: "ทองหล่อ 13", lat: 13.73, lng: 100.58, location_status: "found", location_precision: "street",
    in_bangkok: true, categories: ["dessert"], price_min: null, price_max: null, price_text: null, is_hidden: false, edited_at: null, merged_into_id: null,
    transit_tagged_at: now, created_at: now, updated_at: now,
    transit: [station("Thong Lo", 9), station("Phrom Phong", 20)],
    posts: [
        { raw_post: { id: BigInt(9), permalink: "https://instagram.com/p/new", caption: "ใหม่", posted_at: now, image_url: null, source: { username: "guinhungry" } } },
        { raw_post: { id: BigInt(8), permalink: "https://instagram.com/p/old", caption: null, posted_at: new Date("2026-01-01T00:00:00Z"), image_url: "https://cdn/x.jpg", source: { username: "guinhungry" } } }
    ],
    _count: { posts: 2 }
};

test("a place shows its Thai name, newest post and nearest station", () => {
    const summary = serializeFoodPlace(place, null);
    assert.equal(summary.name, "อาฟเตอร์ ยู");
    assert.equal(summary.latest_posted_at, now);
    assert.equal(summary.thumbnail_url, null, "only our own copy of the newest picture, never Instagram's link");
    assert.deepEqual(summary.nearest_station, { name: "Thong Lo", name_th: null, line: "BTS Sukhumvit Line", walk_min: 9 });
    assert.equal(summary.near_transit, true);

    const detail = serializeFoodPlaceDetail(place, null);
    assert.deepEqual(detail.nearby_stations.map((match) => match.name), ["Thong Lo"]);
    assert.deepEqual(detail.posts.map((post) => post.id), ["9", "8"]);
    assert.equal(detail.source_username, "guinhungry");
});

test("a place inside a venue with a sticker carries that venue", async () => {
    const paragon: StickerVenue = { id: BigInt(114), name: "Siam Paragon", lat: 13.7467785, lng: 100.534954, marker_icon: "siam-paragon.png", radius_m: 100 };
    const bacc: StickerVenue = { id: BigInt(5), name: "BACC", lat: 13.746778, lng: 100.5302625, marker_icon: "bangkok-art-center.png", radius_m: null };
    const at = (lat: number, lng: number, location_precision = "building") => findStickerVenue({ lat, lng, location_precision }, [bacc, paragon], 10)?.id ?? null;

    assert.equal(at(13.7467785, 100.534954), BigInt(114));
    assert.equal(at(13.7472, 100.5352, "manual"), BigInt(114), "about 54 m away, inside its own radius");
    assert.equal(at(13.7450292, 100.5337725), null, "Siam Square One is another building");
    assert.equal(at(13.746778, 100.5302625), BigInt(5));
    assert.equal(at(13.747, 100.5302625), null, "25 m away, beyond the default radius");
    assert.equal(at(13.7467785, 100.534954, "street"), null, "an approximate pin is not inside");

    const service = new FoodPlacesService(
        {
            listPublic: async () => [{ ...place, lat: paragon.lat, lng: paragon.lng, location_precision: "building" }, place],
            listStickerVenues: async () => [paragon],
            listAll: async () => [], findPublic: async () => null, findAny: async () => null,
            update: async () => assert.fail("must not update"), merge: async () => assert.fail("must not merge")
        },
        async () => 10
    );
    const [inside, outside] = await service.list({});
    assert.deepEqual(inside.venue, { id: "114", name: "Siam Paragon", lat: 13.7467785, lng: 100.534954, marker_icon: "siam-paragon.png" });
    assert.equal(outside.venue, null);
});

test("moving the pin marks it manual and queues it for station matching", () => {
    assert.deepEqual(foodPlaceChanges({ lat: 13.7, lng: 100.5 }, now), {
        in_bangkok: true, edited_at: now, updated_at: now, lat: 13.7, lng: 100.5, location_status: "manual", location_precision: "manual", transit_tagged_at: null
    });
    assert.equal(foodPlaceChanges({ lat: 13.7, lng: 100.5, in_bangkok: false }, now).in_bangkok, false);
    assert.equal(foodPlaceChanges({ lat: null, lng: null }, now).location_status, "not_found");
    assert.deepEqual(foodPlaceChanges({ is_hidden: true }, now), { is_hidden: true, edited_at: now, updated_at: now });
});

test("an edit is checked before it reaches the database", async () => {
    const ok = (body: unknown) => foodPlaceUpdateSchema.safeParse(body).success;
    assert.ok(ok({ categories: ["cafe", "bakery"] }));
    assert.ok(ok({ lat: null, lng: null }));
    for (const bad of [{}, { lat: 13.7 }, { lat: 13.7, lng: null }, { categories: ["sushi"] }, { categories: ["cafe", "cafe"] }, { price_min: 200, price_max: 100 }, { name: " " }, { name_key: "x" }]) {
        assert.ok(!ok(bad), JSON.stringify(bad));
    }

    const service = new FoodPlacesService({
        listPublic: async () => [], listStickerVenues: async () => [], listAll: async () => [], findPublic: async () => null, findAny: async () => null,
        update: async () => assert.fail("must not update"), merge: async () => assert.fail("must not merge")
    });
    await assert.rejects(service.getById("1"), /not found/);
    await assert.rejects(service.getById("abc"), /Invalid food place id/);
    await assert.rejects(service.update("1", { lat: 1 }), /together/);
    await assert.rejects(service.merge({ target_id: "1", source_id: "1" }), /into itself/);
});
