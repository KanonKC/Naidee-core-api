import { haversineMeters, Point, straightWalkMinutes, WALK_DETOUR_FACTOR } from "@/libs/travel/geo";

/** Walking minutes and meters between every pair of points: [from][to]. */
export interface WalkMatrix {
    minutes: number[][];
    meters: number[][];
}

/** Answers "how long is the walk between each of these points". */
export interface WalkingRouter {
    /** Which engine produced the numbers, for logs and the admin check. */
    readonly name: "osrm" | "straight_line";
    matrix(points: Point[]): Promise<WalkMatrix>;
}

/** No-dependency estimate: straight line x 1.3 at 80 m per minute. */
export class StraightLineRouter implements WalkingRouter {
    readonly name = "straight_line" as const;

    async matrix(points: Point[]): Promise<WalkMatrix> {
        const meters = points.map((a) => points.map((b) => Math.round(haversineMeters(a, b) * WALK_DETOUR_FACTOR)));
        const minutes = points.map((a) => points.map((b) => straightWalkMinutes(haversineMeters(a, b))));
        return { minutes, meters };
    }
}

const OSRM_TIMEOUT_MS = 15_000;

interface OsrmTableResponse {
    code: string;
    message?: string;
    durations?: (number | null)[][];
    distances?: (number | null)[][];
}

/**
 * A self-hosted OSRM with the foot profile. One /table call answers the whole
 * matrix. A pair OSRM cannot route (null) falls back to the straight-line
 * estimate for that pair only.
 */
export class OsrmRouter implements WalkingRouter {
    readonly name = "osrm" as const;
    private readonly baseUrl: string;

    constructor(baseUrl: string, private readonly fetchImpl: typeof fetch = fetch) {
        this.baseUrl = baseUrl.replace(/\/+$/, "");
    }

    async matrix(points: Point[]): Promise<WalkMatrix> {
        if (points.length === 0) return { minutes: [], meters: [] };
        // OSRM takes lng,lat.
        const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
        const url = `${this.baseUrl}/table/v1/foot/${coords}?annotations=duration,distance`;
        const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
        if (!response.ok) throw new Error(`OSRM responded with HTTP ${response.status}`);
        const body = (await response.json()) as OsrmTableResponse;
        if (body.code !== "Ok" || !body.durations) throw new Error(`OSRM table failed: ${body.code} ${body.message ?? ""}`.trim());

        const fallback = await new StraightLineRouter().matrix(points);
        const minutes = body.durations.map((row, i) => row.map((seconds, j) => (seconds == null ? fallback.minutes[i][j] : Math.ceil(seconds / 60))));
        const meters = body.durations.map((row, i) =>
            row.map((_, j) => {
                const value = body.distances?.[i]?.[j];
                return value == null ? fallback.meters[i][j] : Math.round(value);
            })
        );
        return { minutes, meters };
    }
}

/** OSRM when a base URL is set, the straight-line estimate otherwise. */
export function walkingRouterFor(osrmBaseUrl: string): WalkingRouter {
    return osrmBaseUrl ? new OsrmRouter(osrmBaseUrl) : new StraightLineRouter();
}
