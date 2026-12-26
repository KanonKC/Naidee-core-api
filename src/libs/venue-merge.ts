/** The parts of venue matching that need no database, shared by the API and the merge script. */

export interface VenuePin {
    id: bigint;
    name: string;
    name_th: string | null;
    lat: number | null;
    lng: number | null;
    marker_icon: string | null;
    radius_m: number | null;
    event_count: number;
}

export interface PlannedMerge {
    target: VenuePin;
    source: VenuePin;
    distance_m: number;
    /** The radius the source fell into. */
    radius_m: number;
}

/**
 * Mirrors Ingestion-Service's normalizeVenueName (venue.go): lowercase,
 * collapse whitespace, trim trailing punctuation/space. Kept in sync by hand —
 * a name edited here must still match the same normalized key that venue
 * resolution looks up during ingestion.
 */
export function normalizeVenueName(raw: string): string {
    const collapsed = raw.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
    return collapsed.replace(/[\s\p{P}]+$/gu, "");
}

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Spelling differences that do not make another place: spacing, punctuation, center/centre. */
const spelling = (name: string) =>
    name
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
        .replace(/center/g, "centre");

/**
 * The text to keep on events when `source` is a place inside `target`, such as
 * a cinema in a mall, or null when it is the same place under another name.
 * Mirrors placeInside in Ingestion-Service's venue.go.
 */
export function placeInside(
    target: Pick<VenuePin, "name">,
    source: Pick<VenuePin, "name" | "name_th">,
    distance: number | null,
    defaultRadius: number
): string | null {
    if (distance === null || distance <= defaultRadius || spelling(target.name) === spelling(source.name)) return null;
    return source.name_th ?? source.name;
}

/** Which of several candidates is the one to keep: its own icon, then most events, then oldest. */
function byPreference(a: VenuePin, b: VenuePin): number {
    return Number(b.marker_icon !== null) - Number(a.marker_icon !== null) || b.event_count - a.event_count || (a.id < b.id ? -1 : 1);
}

/**
 * Works out which venues belong to another one. Venues with their own radius are
 * main venues: they take in what lies inside it (the nearest one wins) and are
 * never folded into anything. The rest are grouped by the default radius around
 * the preferred venue of each group.
 */
export function planMerges(venues: VenuePin[], defaultRadius: number): PlannedMerge[] {
    const pinned = venues.filter((venue): venue is VenuePin & { lat: number; lng: number } => venue.lat !== null && venue.lng !== null).sort(byPreference);
    const mains = pinned.filter((venue) => venue.radius_m !== null);
    const plan: PlannedMerge[] = [];

    const rest = pinned.filter((source) => {
        if (source.radius_m !== null) return false;
        const nearest = mains
            .map((target) => ({ target, source, distance_m: distanceMeters(target, source), radius_m: target.radius_m! }))
            .filter((match) => match.distance_m <= match.radius_m)
            .sort((a, b) => a.distance_m - b.distance_m)[0];
        if (nearest) plan.push(nearest);
        return !nearest;
    });

    const taken = new Set<bigint>();
    for (const target of rest) {
        if (taken.has(target.id)) continue;
        taken.add(target.id);
        for (const source of rest) {
            const distance_m = distanceMeters(target, source);
            if (taken.has(source.id) || distance_m > defaultRadius) continue;
            taken.add(source.id);
            plan.push({ target, source, distance_m, radius_m: defaultRadius });
        }
    }
    return plan;
}
