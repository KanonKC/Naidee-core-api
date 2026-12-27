import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { BadRequestError, ConflictError, NotFoundError } from "@/errors";
import { liveConfig } from "@/libs/live-config";
import type { FoodPlaceUpdate } from "@/schemas/food-place.schema";

export interface ListFoodPlacesFilters {
    categories?: string[];
    /** Only places with a rail station within NEAR_TRANSIT_WALK_MIN. */
    nearTransit?: boolean;
}

/** What the public map shows. A place nobody posts about any more, such as after an edited caption, drops off. */
export const PUBLIC_FOOD_PLACE = {
    is_hidden: false,
    merged_into_id: null,
    in_bangkok: true,
    lat: { not: null },
    lng: { not: null },
    posts: { some: {} }
} satisfies Prisma.FoodPlaceWhereInput;

/** Shops without a pin that would be on the map if they had one. */
export const FOOD_PLACE_TO_REVIEW = {
    is_hidden: false,
    merged_into_id: null,
    lat: null,
    location_status: { in: ["not_found", "no_place"] },
    posts: { some: {} },
    // NOT false: a shop whose post does not say where it is may well be in Bangkok.
    OR: [{ in_bangkok: null }, { in_bangkok: true }]
} satisfies Prisma.FoodPlaceWhereInput;

/** A venue shown on the maps as a sticker instead of a pin. */
export interface StickerVenue {
    id: bigint;
    name: string;
    lat: number;
    lng: number;
    marker_icon: string;
    /** NULL = the default radius. */
    radius_m: number | null;
}

const newestFirst = [{ raw_post: { posted_at: "desc" } }, { raw_post_id: "desc" }] satisfies Prisma.FoodPlacePostOrderByWithRelationInput[];
const closestFirst = [{ walk_min: "asc" }, { distance_m: "asc" }] satisfies Prisma.FoodPlaceTransitOrderByWithRelationInput[];

const summaryInclude = {
    transit: { orderBy: closestFirst, include: { station: true }, take: 1 },
    posts: { orderBy: newestFirst, take: 1, select: { raw_post: { select: { posted_at: true, image_url: true } } } },
    _count: { select: { posts: true } }
} satisfies Prisma.FoodPlaceInclude;

const detailInclude = {
    transit: { orderBy: closestFirst, include: { station: true } },
    posts: {
        orderBy: newestFirst,
        select: {
            raw_post: {
                select: { id: true, permalink: true, caption: true, posted_at: true, image_url: true, source: { select: { username: true } } }
            }
        }
    },
    _count: { select: { posts: true } }
} satisfies Prisma.FoodPlaceInclude;

export type FoodPlaceSummary = Prisma.FoodPlaceGetPayload<{ include: typeof summaryInclude }>;
export type FoodPlaceDetail = Prisma.FoodPlaceGetPayload<{ include: typeof detailInclude }>;

/**
 * The columns an admin edit writes. The keys posts are matched on stay as they
 * are, so a corrected name does not make the next post create the place again.
 */
export function foodPlaceChanges(update: FoodPlaceUpdate, now = new Date()): Prisma.FoodPlaceUpdateInput {
    const { lat, lng, ...details } = update;
    const changes: Prisma.FoodPlaceUpdateInput = { ...details, edited_at: now, updated_at: now };
    if (lat === undefined) return changes;

    const pinned = lat !== null;
    return {
        // A pin placed by hand is meant to be seen, whatever the post said about the province.
        ...(pinned ? { in_bangkok: true } : {}),
        ...changes,
        lat,
        lng,
        location_status: pinned ? "manual" : "not_found",
        location_precision: pinned ? "manual" : null,
        transit_tagged_at: null
    };
}

export class FoodPlacesRepository {
    listPublic(filters: ListFoodPlacesFilters): Promise<FoodPlaceSummary[]> {
        return prisma.foodPlace.findMany({
            where: {
                ...PUBLIC_FOOD_PLACE,
                ...(filters.categories?.length ? { categories: { hasSome: filters.categories } } : {}),
                ...(filters.nearTransit ? { transit: { some: { walk_min: { lte: liveConfig.nearTransitWalkMin } } } } : {})
            },
            include: summaryInclude,
            orderBy: { id: "asc" }
        });
    }

    findPublic(id: bigint): Promise<FoodPlaceDetail | null> {
        return prisma.foodPlace.findFirst({ where: { ...PUBLIC_FOOD_PLACE, id }, include: detailInclude });
    }

    async listStickerVenues(): Promise<StickerVenue[]> {
        const venues = await prisma.venue.findMany({
            where: { marker_icon: { not: null }, lat: { not: null }, lng: { not: null } },
            select: { id: true, name: true, lat: true, lng: true, marker_icon: true, radius_m: true }
        });
        // The filter above rules out the nulls, but the generated type does not know.
        return venues as StickerVenue[];
    }

    /** Every place for the admin page, merged ones left out. Hundreds of rows, so no paging. */
    listAll(): Promise<FoodPlaceSummary[]> {
        return prisma.foodPlace.findMany({ where: { merged_into_id: null }, include: summaryInclude, orderBy: { id: "desc" } });
    }

    findAny(id: bigint): Promise<FoodPlaceDetail | null> {
        return prisma.foodPlace.findUnique({ where: { id }, include: detailInclude });
    }

    async update(id: bigint, update: FoodPlaceUpdate): Promise<FoodPlaceDetail> {
        return prisma.$transaction(async (tx) => {
            const current = (await lockPlaces(tx, [id])).get(id)!;
            if (current.merged_into_id !== null) throw new ConflictError(`Food place ${id} was merged into ${current.merged_into_id}`);
            // One end of the price may be edited on its own, so the pair is checked against what is stored.
            const min = update.price_min === undefined ? current.price_min : update.price_min;
            const max = update.price_max === undefined ? current.price_max : update.price_max;
            if (min !== null && max !== null && min > max) throw new BadRequestError("price_min must not be above price_max");

            if (update.lat !== undefined) await tx.foodPlaceTransit.deleteMany({ where: { place_id: id } });
            return tx.foodPlace.update({ where: { id }, data: foodPlaceChanges(update), include: detailInclude });
        });
    }

    /**
     * Folds source into target: its posts move over and the row is kept only to
     * lead later posts about it to target.
     */
    async merge(targetId: bigint, sourceId: bigint): Promise<FoodPlaceDetail> {
        return prisma.$transaction(async (tx) => {
            const places = await lockPlaces(tx, [targetId, sourceId]);
            const target = places.get(targetId)!;
            const source = places.get(sourceId)!;
            for (const place of [target, source]) {
                if (place.merged_into_id !== null) throw new ConflictError(`Food place ${place.id} was already merged into ${place.merged_into_id}`);
            }
            if (target.lat === null && source.lat !== null) {
                throw new BadRequestError(`Food place ${targetId} has no pin but ${sourceId} does: merge the other way round, or set the pin first`);
            }

            await tx.$executeRaw`
                INSERT INTO food_place_posts (place_id, raw_post_id)
                SELECT ${targetId}, raw_post_id FROM food_place_posts WHERE place_id = ${sourceId}
                ON CONFLICT DO NOTHING`;
            await tx.foodPlacePost.deleteMany({ where: { place_id: sourceId } });
            const now = new Date();
            await tx.foodPlace.updateMany({
                where: { OR: [{ id: sourceId }, { merged_into_id: sourceId }] },
                data: { merged_into_id: targetId, updated_at: now }
            });
            return tx.foodPlace.update({ where: { id: targetId }, data: { updated_at: now }, include: detailInclude });
        });
    }
}

/** Locks the rows so a food run cannot change them halfway, and fails on a missing id. */
async function lockPlaces(tx: Prisma.TransactionClient, ids: bigint[]) {
    await tx.$queryRaw`SELECT id FROM food_places WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const byId = new Map((await tx.foodPlace.findMany({ where: { id: { in: ids } } })).map((place) => [place.id, place]));
    for (const id of ids) {
        if (!byId.has(id)) throw new NotFoundError(`Food place not found: id=${id}`);
    }
    return byId;
}
