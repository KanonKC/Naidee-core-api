import { BadRequestError, NotFoundError } from "@/errors";
import { liveConfig } from "@/libs/live-config";
import { FoodPlaceDetail, FoodPlacesRepository, FoodPlaceSummary, ListFoodPlacesFilters } from "@/repositories/food-places.repository";
import { foodPlaceMergeSchema, foodPlaceUpdateSchema } from "@/schemas/food-place.schema";
import { serializeStation } from "@/services/events.service";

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

export function serializeFoodPlace(place: FoodPlaceSummary | FoodPlaceDetail) {
    return { ...serializeCommon(place), name: place.name_th ?? place.name };
}

export function serializeFoodPlaceDetail(place: FoodPlaceDetail) {
    return {
        ...serializeFoodPlace(place),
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

type Repository = Pick<FoodPlacesRepository, "listPublic" | "findPublic" | "listAll" | "findAny" | "update" | "merge">;

export class FoodPlacesService {
    constructor(private readonly repository: Repository = new FoodPlacesRepository()) {}

    async list(filters: ListFoodPlacesFilters) {
        return (await this.repository.listPublic(filters)).map(serializeFoodPlace);
    }

    async getById(id: string) {
        const place = await this.repository.findPublic(parseId(id));
        if (!place) throw new NotFoundError("Food place not found");
        return serializeFoodPlaceDetail(place);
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
