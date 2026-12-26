/** A lat/lng pair. */
export interface Point {
    lat: number;
    lng: number;
}

const EARTH_RADIUS_M = 6_371_000;

/**
 * Same pace and detour as Ingestion's straight-line walking estimate
 * (providers/walking), so a walk computed here matches venue_transit.walk_min.
 */
export const WALK_DETOUR_FACTOR = 1.3;
export const WALK_METERS_PER_MINUTE = 80;

/** Great-circle distance in meters. */
export function haversineMeters(a: Point, b: Point): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Walking minutes, rounded up, for a straight-line distance in meters. */
export function straightWalkMinutes(meters: number): number {
    return Math.ceil((meters * WALK_DETOUR_FACTOR) / WALK_METERS_PER_MINUTE);
}
