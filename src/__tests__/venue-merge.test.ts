import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toCsv } from "@/libs/csv";
import { distanceMeters, normalizeVenueName, placeInside, planMerges, VenuePin } from "@/libs/venue-merge";
import { venueBulkUpdateSchema, venueMergeSchema } from "@/schemas/venue.schema";
import { venueDefaultRadius } from "@/services/venues.service";

/** A venue `east` metres east of a point in Siam. */
function pin(id: number, name: string, east: number | null, extra: Partial<VenuePin> = {}): VenuePin {
    const metersPerDegree = 111_194.93 * Math.cos((13.7466 * Math.PI) / 180);
    return {
        id: BigInt(id), name, name_th: null, marker_icon: null, radius_m: null, event_count: 1,
        lat: east === null ? null : 13.7466,
        lng: east === null ? null : 100.5347 + east / metersPerDegree,
        ...extra
    };
}

const pairs = (venues: VenuePin[], radius = 10) => planMerges(venues, radius).map(({ source, target }) => `${source.name} -> ${target.name}`).sort();

test("distance is in metres", () => {
    const [a, b] = [pin(1, "a", 0), pin(2, "b", 100)] as { lat: number; lng: number }[];
    assert.ok(Math.abs(distanceMeters(a, b) - 100) < 0.1);
});

test("without a radius only pins within the default distance merge", () => {
    // TCDC and the post office are 15 m apart and different places.
    assert.deepEqual(pairs([pin(1, "TCDC", 0, { event_count: 5 }), pin(2, "TCDC Bangkok", 0), pin(3, "Post Office", 15)]), ["TCDC Bangkok -> TCDC"]);
    assert.deepEqual(pairs([pin(1, "TCDC", 0, { event_count: 5 }), pin(3, "Post Office", 15)], 20), ["Post Office -> TCDC"]);
});

test("a main venue takes in what lies in its radius and is never taken in", () => {
    const venues = [
        pin(1, "Mall", 0, { radius_m: 100 }),
        pin(2, "Cinema", 85, { event_count: 50 }),
        pin(3, "Far", 120),
        pin(4, "Hall", 60, { radius_m: 50 })
    ];
    // The cinema is in both radii: the hall is nearer. The hall itself stays.
    assert.deepEqual(pairs(venues), ["Cinema -> Hall"]);
    assert.deepEqual(pairs(venues.slice(0, 3)), ["Cinema -> Mall"]);
});

test("the venue kept is the one with an icon, then most events, then the oldest", () => {
    assert.deepEqual(pairs([pin(1, "Old", 0, { event_count: 9 }), pin(2, "Icon", 0, { marker_icon: "x.png" })]), ["Old -> Icon"]);
    assert.deepEqual(pairs([pin(1, "Few", 0), pin(2, "Many", 0, { event_count: 9 })]), ["Few -> Many"]);
    assert.deepEqual(pairs([pin(2, "Newer", 0), pin(1, "Older", 0)]), ["Newer -> Older"]);
});

test("a venue is merged once, never through a chain, and pinless venues are left alone", () => {
    const venues = [pin(1, "A", 0, { event_count: 3 }), pin(2, "B", 8, { event_count: 2 }), pin(3, "C", 16), pin(4, "Nowhere", null)];
    assert.deepEqual(pairs(venues), ["B -> A"]);
});

test("only a place inside a venue leaves its name on events", () => {
    const mall = { name: "Siam Paragon" };
    assert.equal(placeInside(mall, { name: "Siam Paragon Cineplex", name_th: "พารากอน ซีนีเพล็กซ์" }, 85, 10), "พารากอน ซีนีเพล็กซ์");
    assert.equal(placeInside(mall, { name: "Paragon", name_th: null }, 0, 10), null, "same spot is the same place");
    assert.equal(placeInside({ name: "Queen Sirikit National Convention Centre" }, { name: "Queen Sirikit National Convention Center", name_th: null }, 216, 10), null);
    assert.equal(placeInside(mall, { name: "Nextopia", name_th: null }, null, 10), null, "no pin, no telling");
});

test("names normalise as in Ingestion-Service", () => {
    for (const raw of ["Central   World", " central world. ", "CENTRAL WORLD !"]) assert.equal(normalizeVenueName(raw), "central world");
    assert.equal(normalizeVenueName(" -- "), "");
});

test("a plan survives the trip through CSV", () => {
    const rows = [["id", "name"], ["1", 'ATTA "Gallery", Warehouse30'], ["2", "หอศิลป์"]];
    assert.deepEqual(parseCsv(toCsv(rows)), rows);
    assert.deepEqual(parseCsv("a,b\n\n1,\n"), [["a", "b"], ["1", ""]]);
});

test("request validation", () => {
    const patch = (item: object) => venueBulkUpdateSchema.safeParse({ data: [{ id: "1", ...item }] }).success;
    assert.ok(patch({ radius_m: 100 }));
    assert.ok(patch({ radius_m: null }));
    for (const radius_m of [0, 5001, 10.5, "100"]) assert.ok(!patch({ radius_m }), String(radius_m));
    assert.ok(!patch({}));

    const merge = (target_id: unknown, source_ids: unknown) => venueMergeSchema.safeParse({ target_id, source_ids }).success;
    assert.ok(merge("1", ["2", 3]));
    assert.ok(!merge("1", ["1"]));
    assert.ok(!merge("1", ["2", "2"]));
    assert.ok(!merge("1", []));
    assert.ok(!merge("x", ["2"]));
});

test("the default radius is the admin value, or 10 m", async () => {
    const stored = (value: string | null) => ({ find: async () => (value === null ? null : ({ value } as never)) });
    assert.equal(await venueDefaultRadius(stored("12")), 12);
    assert.equal(await venueDefaultRadius(stored(null)), 10);
    assert.equal(await venueDefaultRadius(stored("wide")), 10);
});
