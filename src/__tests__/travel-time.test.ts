import { test } from "node:test";
import assert from "node:assert/strict";
import { RailNetwork, RAIL_METERS_PER_MINUTE } from "@/libs/travel/rail-network";
import { OsrmRouter, StraightLineRouter, WalkingRouter } from "@/libs/travel/walking-router";
import { BOARDING_MIN, TravelTimeService } from "@/services/travel-time.service";
import { liveConfig } from "@/libs/live-config";

const st = (id: number, name: string, line: string, lat: number, lng: number) => ({ id: BigInt(id), name, name_th: null, line, lat, lng });
const SUK = "BTS Sukhumvit Line";
const SIL = "BTS Silom Line";
const BLUE = "MRT Blue Line";

// A small slice of central Bangkok.
const stations = [
    st(1, "National Stadium", SIL, 13.7466, 100.529),
    st(2, "Siam", SIL, 13.7456, 100.5341),
    st(3, "Siam", SUK, 13.7456, 100.5341),
    st(4, "Chit Lom", SUK, 13.7441, 100.543),
    st(5, "Phloen Chit", SUK, 13.7431, 100.5489),
    st(6, "Sala Daeng", SIL, 13.7286, 100.5343),
    st(7, "Si Lom", BLUE, 13.7294, 100.5361),
    st(8, "Sam Yan", BLUE, 13.7323, 100.5299)
];
const link = (a: number, b: number, kind: string, distance_m: number) => ({ from_station_id: BigInt(a), to_station_id: BigInt(b), kind, distance_m });
const links = [
    link(1, 2, "ride", 600),
    link(2, 6, "ride", 1900), // Ratchadamri unnamed in OSM: one longer hop
    link(3, 4, "ride", 970),
    link(4, 5, "ride", 640),
    link(7, 8, "ride", 750),
    link(2, 3, "transfer", 0),
    link(6, 7, "transfer", 200)
];

test("rail network finds the fastest trip and groups it into legs per line", () => {
    const network = new RailNetwork(stations, links);
    const trip = network.trip(BigInt(1), BigInt(5))!;
    assert.deepEqual(
        trip.legs.map((l) => `${l.line}: ${l.from.name} -> ${l.to.name} (${l.stops})`),
        [`${SIL}: National Stadium -> Siam (1)`, `${SUK}: Siam -> Phloen Chit (2)`]
    );
    // 600 + 970 + 640 m of riding, plus the Siam change (0 m walk + 4 min).
    assert.equal(trip.minutes, (600 + 970 + 640) / RAIL_METERS_PER_MINUTE + 4);

    // Links are two-way.
    assert.equal(network.trip(BigInt(5), BigInt(1))!.minutes, trip.minutes);
    // Across a transfer between differently named stations.
    assert.deepEqual(network.trip(BigInt(8), BigInt(1))!.legs.map((l) => l.line), [BLUE, SIL]);
    // Unknown or unconnected.
    assert.equal(network.trip(BigInt(1), BigInt(99)), null);
});

class FakeRepo {
    walks: { venue_id: bigint; station_id: bigint; walk_min: number }[] = [];
    async stations() {
        return stations;
    }
    async links() {
        return links;
    }
    async venueWalks(ids: bigint[]) {
        return this.walks.filter((w) => ids.includes(w.venue_id));
    }
}

test("a long walk becomes a rail trip, a short one stays a walk", async () => {
    const service = new TravelTimeService(new FakeRepo(), () => new StraightLineRouter());
    // Next to National Stadium, next to Phloen Chit, and a block from Phloen Chit.
    const { router, travel } = await service.matrix([
        { lat: 13.7466, lng: 100.5292 },
        { lat: 13.7433, lng: 100.5489 },
        { lat: 13.7425, lng: 100.5505 }
    ]);
    assert.equal(router, "straight_line");
    assert.equal(travel[0][0].minutes, 0);

    const far = travel[0][1];
    assert.equal(far.mode, "rail");
    assert.ok(far.minutes < far.walk_min, `rail ${far.minutes} should beat walking ${far.walk_min}`);
    assert.equal(far.rail!.legs[0].from.name, "National Stadium");
    assert.equal(far.rail!.legs[far.rail!.legs.length - 1].to.name, "Phloen Chit");
    assert.equal(far.minutes, far.rail!.walk_to_station_min + far.rail!.ride_min + far.rail!.walk_from_station_min);
    assert.ok(far.rail!.ride_min >= BOARDING_MIN);

    const near = travel[1][2];
    assert.equal(near.mode, "walk");
    assert.equal(near.minutes, near.walk_min);
});

test("a venue uses its stored station walks instead of the estimate", async () => {
    const repo = new FakeRepo();
    // Stored as a 25-minute walk to its only station: rail cannot win.
    repo.walks = [{ venue_id: BigInt(42), station_id: BigInt(1), walk_min: 25 }];
    const service = new TravelTimeService(repo, () => new StraightLineRouter());
    const { travel } = await service.matrix([
        { lat: 13.7466, lng: 100.5292, venueId: BigInt(42) },
        { lat: 13.7433, lng: 100.5489 }
    ]);
    assert.equal(travel[0][1].rail!.walk_to_station_min, 25);
    assert.equal(travel[0][1].mode, "walk");
});

test("OSRM's table answer is used, with the estimate for pairs it cannot route", async () => {
    let calledUrl = "";
    const fakeFetch = (async (url: string) => {
        calledUrl = url;
        return new Response(JSON.stringify({ code: "Ok", durations: [[0, 600], [null, 0]], distances: [[0, 700], [null, 0]] }));
    }) as unknown as typeof fetch;
    const points = [
        { lat: 13.7466, lng: 100.5292 },
        { lat: 13.7433, lng: 100.5489 }
    ];
    const result = await new OsrmRouter("http://osrm:5000/", fakeFetch).matrix(points);
    assert.equal(calledUrl, "http://osrm:5000/table/v1/foot/100.529200,13.746600;100.548900,13.743300?annotations=duration,distance");
    assert.equal(result.minutes[0][1], 10);
    assert.equal(result.meters[0][1], 700);
    const estimate = await new StraightLineRouter().matrix(points);
    assert.equal(result.minutes[1][0], estimate.minutes[1][0]);
});

test("a failing OSRM falls back to the straight-line estimate", async () => {
    const broken: WalkingRouter = {
        name: "osrm",
        matrix: async () => {
            throw new Error("connection refused");
        }
    };
    const before = liveConfig.osrmBaseUrl;
    liveConfig.osrmBaseUrl = "http://osrm:5000";
    try {
        const service = new TravelTimeService(new FakeRepo(), () => broken);
        const { router, travel } = await service.matrix([
            { lat: 13.7466, lng: 100.5292 },
            { lat: 13.7433, lng: 100.5489 }
        ]);
        assert.equal(router, "straight_line");
        assert.ok(travel[0][1].walk_min > 0);
    } finally {
        liveConfig.osrmBaseUrl = before;
    }
});
