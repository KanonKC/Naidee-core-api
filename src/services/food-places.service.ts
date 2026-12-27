import { BadRequestError, NotFoundError } from "@/errors";
import { liveConfig } from "@/libs/live-config";
import { distanceMeters } from "@/libs/venue-merge";
import { FoodPlaceDetail, FoodPlacesRepository, FoodPlaceSummary, ListFoodPlacesFilters, StickerVenue } from "@/repositories/food-places.repository";
import { foodPlaceMergeSchema, foodPlaceUpdateSchema } from "@/schemas/food-place.schema";
import { serializeStation } from "@/services/events.service";
import { venueDefaultRadius } from "@/services/venues.service";

function parseId(value: string): bigint {
    if (!/^\d{1,18}$/.test(value)) throw new BadRequestError(`Invalid food place id: ${value}`);
    return BigInt(value);
}

/** What both the map and the admin page show of a place. */
function serializeCommon(place: FoodPlaceSummary | FoodPlaceDetail) {
    const nearest = place.transit[0] ? serializeStation(place.transit[0]) : null;
    const newest = place.posts[0]?.raw_post;
    return {
        id: place.id.toString(),
        branch: place.branch,
        address_text: place.address_text,
        lat: place.lat,
        lng: place.lng,
        /** building | street (approximate) | manual */
        location_precision: place.location_precision,
        categories: place.categories,
        price_min: place.price_min,
        price_max: place.price_max,
        price_text: place.price_text,
        nearest_station: nearest,
        near_transit: nearest !== null && nearest.walk_min <= liveConfig.nearTransitWalkMin,
        /** Only our own copy: Instagram's links expire after a few days. */
        thumbnail_url: newest?.image_url ?? null,
        post_count: place._count.posts,
        latest_posted_at: newest?.posted_at ?? null
    };
}

function serializePosts(place: FoodPlaceDetail) {
    return place.posts.map(({ raw_post: post }) => ({
        id: post.id.toString(),
        permalink: post.permalink,
        caption: post.caption,
        posted_at: post.posted_at,
        thumbnail_url: post.image_url
    }));
}

/**
 * The venue with a sticker that a place is inside, the closest one if several, so
 * the food map can show the sticker the event map has. A street-level pin is only
 * near the shop, so it never counts as inside.
 */
export function findStickerVenue(
    place: Pick<FoodPlaceSummary, "lat" | "lng" | "location_precision">,
    venues: StickerVenue[],
    defaultRadius: number
): StickerVenue | null {
    if (place.lat === null || place.lng === null || place.location_precision === "street") return null;
    const pin = { lat: place.lat, lng: place.lng };
    return (
        venues
            .map((venue) => ({ venue, distance: distanceMeters(venue, pin) }))
            .filter(({ venue, distance }) => distance <= (venue.radius_m ?? defaultRadius))
            .sort((a, b) => a.distance - b.distance)[0]?.venue ?? null
    );
}

export function serializeFoodPlace(place: FoodPlaceSummary | FoodPlaceDetail, venue: StickerVenue | null) {
    return {
        ...serializeCommon(place),
        name: place.name_th ?? place.name,
        /** Only set for a venue with a sticker. */
        venue: venue && { id: venue.id.toString(), name: venue.name, lat: venue.lat, lng: venue.lng, marker_icon: venue.marker_icon }
    };
}

export function serializeFoodPlaceDetail(place: FoodPlaceDetail, venue: StickerVenue | null) {
    return {
        ...serializeFoodPlace(place, venue),
        /** Stations that count as near, closest first. An interchange has one entry per line. */
        nearby_stations: place.transit.filter((match) => match.walk_min <= liveConfig.nearTransitWalkMin).map(serializeStation),
        posts: serializePosts(place),
        source_username: place.posts[0]?.raw_post.source.username ?? null
    };
}

function serializeAdmin(place: FoodPlaceSummary | FoodPlaceDetail) {
    return {
        ...serializeCommon(place),
        name: place.name,
        name_th: place.name_th,
        place_queries: place.place_queries,
        location_status: place.location_status,
        in_bangkok: place.in_bangkok,
        is_hidden: place.is_hidden,
        edited_at: place.edited_at,
        created_at: place.created_at
    };
}

function serializeAdminDetail(place: FoodPlaceDetail) {
    return { ...serializeAdmin(place), posts: serializePosts(place) };
}

type Repository = Pick<FoodPlacesRepository, "listPublic" | "findPublic" | "listStickerVenues" | "listAll" | "findAny" | "update" | "merge">;

export class FoodPlacesService {
    constructor(
        private readonly repository: Repository = new FoodPlacesRepository(),
        private readonly defaultRadius: () => Promise<number> = venueDefaultRadius
    ) {}

    async list(filters: ListFoodPlacesFilters) {
        const [places, venues, defaultRadius] = await Promise.all([
            this.repository.listPublic(filters),
            this.repository.listStickerVenues(),
            this.defaultRadius()
        ]);
        return places.map((place) => serializeFoodPlace(place, findStickerVenue(place, venues, defaultRadius)));
    }

    async getById(id: string) {
        const place = await this.repository.findPublic(parseId(id));
        if (!place) throw new NotFoundError("Food place not found");
        const [venues, defaultRadius] = await Promise.all([this.repository.listStickerVenues(), this.defaultRadius()]);
        return serializeFoodPlaceDetail(place, findStickerVenue(place, venues, defaultRadius));
    }

    async listForAdmin() {
        return (await this.repository.listAll()).map(serializeAdmin);
    }

    async getForAdmin(id: string) {
        const place = await this.repository.findAny(parseId(id));
        if (!place) throw new NotFoundError("Food place not found");
        return serializeAdminDetail(place);
    }

    async update(id: string, body: unknown) {
        const placeId = parseId(id);
        const parsed = foodPlaceUpdateSchema.safeParse(body);
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        return serializeAdminDetail(await this.repository.update(placeId, parsed.data));
    }

    async merge(body: unknown) {
        const parsed = foodPlaceMergeSchema.safeParse(body);
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        return serializeAdminDetail(await this.repository.merge(BigInt(parsed.data.target_id), BigInt(parsed.data.source_id)));
    }
}
