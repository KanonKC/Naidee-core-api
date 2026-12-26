import { liveConfig } from "@/libs/live-config";
import { haversineMeters, Point, straightWalkMinutes } from "@/libs/travel/geo";
import { RailLeg, RailNetwork } from "@/libs/travel/rail-network";
import { StraightLineRouter, WalkingRouter, walkingRouterFor } from "@/libs/travel/walking-router";
import { StationPoint, TransitRepository } from "@/repositories/transit.repository";
import TLogger, { Layer } from "@/logging/logger";

/** Minutes from reaching the station entrance to sitting on a train: ticket, platform, wait. */
export const BOARDING_MIN = 4;
/**
 * A point with no stored stations (a start or end point) looks for stations
 * within this many straight-line walking minutes.
 */
export const ACCESS_MAX_WALK_MIN = 15;
/** How many of those stations are tried per point. */
const ACCESS_STATIONS = 4;
/** Rail is only suggested when it beats walking by at least this much: a short walk is simpler. */
export const RAIL_MIN_SAVING_MIN = 5;
/** How long the rail network is kept in memory before it is read again. */
const NETWORK_TTL_MS = 10 * 60_000;

export interface TravelPoint extends Point {
    /** When set, the venue's stored station walks (venue_transit) are used. */
    venueId?: bigint;
}

interface StationRef {
    id: string;
    name: string;
    name_th: string | null;
    line: string;
}

export interface RailRoute {
    minutes: number;
    walk_to_station_min: number;
    ride_min: number;
    walk_from_station_min: number;
    legs: { line: string; from: StationRef; to: StationRef; stops: number }[];
}

/** How to get from one point to another. */
export interface Travel {
    /** The faster of walking and rail, rounded up. */
    minutes: number;
    mode: "walk" | "rail";
    walk_min: number;
    walk_m: number;
    /** The best rail option, when there is one, even if walking is faster. */
    rail: RailRoute | null;
}

export interface TravelMatrix {
    /** osrm or straight_line: what the walking minutes came from. */
    router: WalkingRouter["name"];
    /** [from][to]. The diagonal is a zero-minute walk. */
    travel: Travel[][];
}

interface Access {
    stationId: bigint;
    walkMin: number;
}

/**
 * Travel time between points by walking or by rail plus walking, for Day Trip.
 * Walking comes from OSRM when OSRM_BASE_URL is set, else the straight-line
 * estimate. Rail comes from the transit_links graph.
 */
export class TravelTimeService {
    private network: { value: RailNetwork; stations: StationPoint[]; loadedAt: number } | null = null;
    private readonly logger = new TLogger(Layer.SERVICE);

    constructor(
        private readonly repository: Pick<TransitRepository, "stations" | "links" | "venueWalks"> = new TransitRepository(),
        private readonly routerFor: (osrmBaseUrl: string) => WalkingRouter = walkingRouterFor,
        private readonly now: () => number = Date.now
    ) {}

    async matrix(points: TravelPoint[]): Promise<TravelMatrix> {
        const { walks, router } = await this.walks(points);
        const { value: network, stations } = await this.loadNetwork();
        const access = await this.access(points, stations);

        const travel = points.map((_, i) =>
            points.map((__, j): Travel => {
                const walk_min = walks.minutes[i][j];
                const walk_m = walks.meters[i][j];
                if (i === j) return { minutes: 0, mode: "walk", walk_min: 0, walk_m: 0, rail: null };
                const rail = this.bestRail(network, access[i], access[j]);
                const useRail = rail !== null && rail.minutes + RAIL_MIN_SAVING_MIN <= walk_min;
                return { minutes: useRail ? rail.minutes : walk_min, mode: useRail ? "rail" : "walk", walk_min, walk_m, rail };
            })
        );
        return { router, travel };
    }

    /** OSRM if configured; if it fails, the straight-line estimate for this request. */
    private async walks(points: TravelPoint[]) {
        const router = this.routerFor(liveConfig.osrmBaseUrl);
        try {
            return { walks: await router.matrix(points), router: router.name };
        } catch (error) {
            this.logger.setContext("travelTime.walks", { silent: true }).warn({ message: "OSRM failed, using straight-line walking", error: error as Error });
            const fallback = new StraightLineRouter();
            return { walks: await fallback.matrix(points), router: fallback.name };
        }
    }

    private async loadNetwork() {
        if (this.network && this.now() - this.network.loadedAt < NETWORK_TTL_MS) return this.network;
        const [stations, links] = await Promise.all([this.repository.stations(), this.repository.links()]);
        this.network = { value: new RailNetwork(stations, links), stations, loadedAt: this.now() };
        return this.network;
    }

    /** The stations each point can walk to, with the walk. */
    private async access(points: TravelPoint[], stations: StationPoint[]): Promise<Access[][]> {
        const venueIds = [...new Set(points.flatMap((p) => (p.venueId === undefined ? [] : [p.venueId])))];
        const stored = new Map<string, Access[]>();
        for (const row of await this.repository.venueWalks(venueIds)) {
            const key = row.venue_id.toString();
            if (!stored.has(key)) stored.set(key, []);
            stored.get(key)!.push({ stationId: row.station_id, walkMin: row.walk_min });
        }

        return points.map((point) => {
            const known = point.venueId === undefined ? undefined : stored.get(point.venueId.toString());
            if (known && known.length > 0) return known;
            return stations
                .map((s) => ({ stationId: s.id, walkMin: straightWalkMinutes(haversineMeters(point, s)) }))
                .filter((a) => a.walkMin <= ACCESS_MAX_WALK_MIN)
                .sort((a, b) => a.walkMin - b.walkMin)
                .slice(0, ACCESS_STATIONS);
        });
    }

    private bestRail(network: RailNetwork, from: Access[], to: Access[]): RailRoute | null {
        let best: RailRoute | null = null;
        for (const a of from) {
            for (const b of to) {
                // Walking to one station and back out of it is not a rail trip.
                if (a.stationId === b.stationId) continue;
                const trip = network.trip(a.stationId, b.stationId);
                if (!trip || trip.legs.length === 0) continue;
                const ride_min = Math.ceil(BOARDING_MIN + trip.minutes);
                const minutes = a.walkMin + ride_min + b.walkMin;
                if (!best || minutes < best.minutes) {
                    best = { minutes, walk_to_station_min: a.walkMin, ride_min, walk_from_station_min: b.walkMin, legs: trip.legs.map(serializeLeg) };
                }
            }
        }
        return best;
    }
}

function serializeLeg(leg: RailLeg) {
    const ref = (s: RailLeg["from"]): StationRef => ({ id: s.id.toString(), name: s.name, name_th: s.name_th, line: s.line });
    return { line: leg.line, from: ref(leg.from), to: ref(leg.to), stops: leg.stops };
}
