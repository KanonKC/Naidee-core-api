import { straightWalkMinutes } from "@/libs/travel/geo";

/**
 * Assumed speeds for rail time, from straight-line distance between stations.
 * Bangkok's BTS and MRT average roughly 30 km/h including stops, about 2
 * minutes per ~1 km hop. These are estimates, not timetables.
 */
export const RAIL_METERS_PER_MINUTE = 500;
/** Extra minutes per change of line, on top of walking between the platforms. */
export const TRANSFER_PENALTY_MIN = 4;

export interface RailStation {
    id: bigint;
    name: string;
    name_th: string | null;
    line: string;
}

export interface RailLink {
    from_station_id: bigint;
    to_station_id: bigint;
    /** ride | transfer */
    kind: string;
    distance_m: number;
}

/** One stretch on one line, boarding to alighting. */
export interface RailLeg {
    line: string;
    from: RailStation;
    to: RailStation;
    stops: number;
}

export interface RailTrip {
    minutes: number;
    legs: RailLeg[];
}

interface Edge {
    to: string;
    minutes: number;
    kind: "ride" | "transfer";
}

/**
 * The rail graph built from transit_stations and transit_links. A link is
 * two-way. Shortest times come from Dijkstra on ride and transfer minutes;
 * results from one origin are cached, since a plan asks the same origins over
 * and over.
 */
export class RailNetwork {
    private readonly stations = new Map<string, RailStation>();
    private readonly edges = new Map<string, Edge[]>();
    private readonly cache = new Map<string, { dist: Map<string, number>; prev: Map<string, string> }>();

    constructor(stations: RailStation[], links: RailLink[]) {
        for (const s of stations) {
            this.stations.set(s.id.toString(), s);
            this.edges.set(s.id.toString(), []);
        }
        for (const link of links) {
            const a = link.from_station_id.toString();
            const b = link.to_station_id.toString();
            if (!this.stations.has(a) || !this.stations.has(b)) continue;
            const kind = link.kind === "transfer" ? "transfer" : "ride";
            const minutes = kind === "ride" ? link.distance_m / RAIL_METERS_PER_MINUTE : straightWalkMinutes(link.distance_m) + TRANSFER_PENALTY_MIN;
            this.edges.get(a)!.push({ to: b, minutes, kind });
            this.edges.get(b)!.push({ to: a, minutes, kind });
        }
    }

    get stationCount(): number {
        return this.stations.size;
    }

    station(id: bigint): RailStation | undefined {
        return this.stations.get(id.toString());
    }

    /** Fastest trip between two stations, or null when they are not connected. */
    trip(fromId: bigint, toId: bigint): RailTrip | null {
        const from = fromId.toString();
        const to = toId.toString();
        if (!this.stations.has(from) || !this.stations.has(to)) return null;
        const { dist, prev } = this.search(from);
        const minutes = dist.get(to);
        if (minutes === undefined) return null;
        return { minutes, legs: this.legs(from, to, prev) };
    }

    private search(from: string) {
        const cached = this.cache.get(from);
        if (cached) return cached;

        // A few hundred nodes: a linear scan for the next closest is plenty.
        const dist = new Map<string, number>([[from, 0]]);
        const prev = new Map<string, string>();
        const done = new Set<string>();
        for (;;) {
            let current: string | null = null;
            let best = Infinity;
            for (const [id, d] of dist) {
                if (!done.has(id) && d < best) {
                    best = d;
                    current = id;
                }
            }
            if (current === null) break;
            done.add(current);
            for (const edge of this.edges.get(current) ?? []) {
                const next = best + edge.minutes;
                if (next < (dist.get(edge.to) ?? Infinity)) {
                    dist.set(edge.to, next);
                    prev.set(edge.to, current);
                }
            }
        }
        const result = { dist, prev };
        this.cache.set(from, result);
        return result;
    }

    /** Walks the path back and groups consecutive ride hops into legs per line. */
    private legs(from: string, to: string, prev: Map<string, string>): RailLeg[] {
        const path = [to];
        while (path[0] !== from) path.unshift(prev.get(path[0])!);

        const legs: RailLeg[] = [];
        for (let i = 1; i < path.length; i++) {
            const a = this.stations.get(path[i - 1])!;
            const b = this.stations.get(path[i])!;
            if (a.line !== b.line) continue; // a transfer between legs
            const last = legs[legs.length - 1];
            if (last && last.line === a.line && last.to.id === a.id) {
                last.to = b;
                last.stops++;
            } else {
                legs.push({ line: a.line, from: a, to: b, stops: 1 });
            }
        }
        return legs;
    }
}
