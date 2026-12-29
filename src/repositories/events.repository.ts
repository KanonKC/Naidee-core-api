import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { liveConfig } from "@/libs/live-config";

export const PUBLIC_REVIEW_STATUSES = ["approved", "auto_published"];

export interface ListEventsFilters {
    from?: Date;
    to?: Date;
    categories?: string[];
    /** Only events whose venue has a rail station within NEAR_TRANSIT_WALK_MIN. */
    nearTransit?: boolean;
}

/** Every stored station of the venue, closest first. */
const venueDetailInclude = {
    include: {
        transit: {
            orderBy: [{ walk_min: "asc" }, { distance_m: "asc" }],
            include: { station: true }
        }
    }
} satisfies Prisma.VenueDefaultArgs;

/** Only the closest one, for "เดิน 6 นาทีจาก BTS สยาม" on cards. */
const venueInclude = {
    include: { transit: { ...venueDetailInclude.include.transit, take: 1 } }
} satisfies Prisma.VenueDefaultArgs;

export class EventsRepository {
    list(filters: ListEventsFilters) {
        const where: Prisma.EventWhereInput = {
            is_event: true,
            review_status: { in: PUBLIC_REVIEW_STATUSES },
            venue_id: { not: null }
        };

        if (filters.from || filters.to) {
            where.start_at = {};
            if (filters.from) where.start_at.gte = filters.from;
            if (filters.to) where.start_at.lte = filters.to;
        }

        if (filters.categories && filters.categories.length > 0) {
            where.categories = { hasSome: filters.categories };
        }

        if (filters.nearTransit) {
            where.venue = { transit: { some: { walk_min: { lte: liveConfig.nearTransitWalkMin } } } };
        }

        return prisma.event.findMany({
            where,
            include: {
                venue: venueInclude,
                raw_post: { select: { media_type: true, image_url: true, thumbnail_url: true, media_url: true } }
            },
            orderBy: { start_at: "asc" }
        });
    }

    findById(id: bigint) {
        return prisma.event.findFirst({
            where: {
                id,
                is_event: true,
                review_status: { in: PUBLIC_REVIEW_STATUSES }
            },
            include: {
                venue: venueDetailInclude,
                raw_post: { include: { source: true } }
            }
        });
    }
}

export type EventWithVenue = Awaited<ReturnType<EventsRepository["list"]>>[number];
export type EventWithDetail = NonNullable<Awaited<ReturnType<EventsRepository["findById"]>>>;
