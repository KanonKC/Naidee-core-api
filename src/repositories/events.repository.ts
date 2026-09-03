import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";

const PUBLIC_REVIEW_STATUSES = ["approved", "auto_published"];

export interface ListEventsFilters {
    from?: Date;
    to?: Date;
    categories?: string[];
}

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

        return prisma.event.findMany({
            where,
            include: {
                venue: true,
                raw_post: { select: { thumbnail_url: true, media_url: true } }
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
                venue: true,
                raw_post: { include: { source: true } }
            }
        });
    }
}

export type EventWithVenue = Awaited<ReturnType<EventsRepository["list"]>>[number];
export type EventWithDetail = NonNullable<Awaited<ReturnType<EventsRepository["findById"]>>>;
