import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";

const PUBLIC_REVIEW_STATUSES = ["approved", "auto_published"];

const eventInclude = {
    venue: { include: { transit: { orderBy: [{ walk_min: "asc" }, { distance_m: "asc" }], take: 1, include: { station: true } } } },
    raw_post: { select: { media_type: true, image_url: true, thumbnail_url: true, media_url: true } }
} satisfies Prisma.EventInclude;

const publicEvent: Prisma.EventWhereInput = {
    is_event: true,
    review_status: { in: PUBLIC_REVIEW_STATUSES },
    venue: { lat: { not: null }, lng: { not: null } }
};

export type TripEvent = Prisma.EventGetPayload<{ include: typeof eventInclude }>;

export interface SaveDayTrip {
    share_token: string;
    edit_token_hash: string;
    title: string | null;
    trip_date: Date;
    input: Prisma.InputJsonValue;
    plan: Prisma.InputJsonValue;
}

export class DayTripsRepository {
    /** Public events with a pin on the map, by id. */
    eventsByIds(ids: bigint[]): Promise<TripEvent[]> {
        if (ids.length === 0) return Promise.resolve([]);
        return prisma.event.findMany({ where: { ...publicEvent, id: { in: ids } }, include: eventInclude });
    }

    /** Public events with a pin that may run during [from, to): exact day checks happen in the service. */
    eventsDuring(from: Date, to: Date): Promise<TripEvent[]> {
        return prisma.event.findMany({
            where: {
                ...publicEvent,
                start_at: { lt: to },
                OR: [{ end_at: { gte: from } }, { end_at: null, start_at: { gte: from } }]
            },
            include: eventInclude,
            orderBy: { start_at: "asc" },
            take: 2000
        });
    }

    create(data: SaveDayTrip) {
        return prisma.dayTrip.create({ data });
    }

    findByShareToken(share_token: string) {
        return prisma.dayTrip.findUnique({ where: { share_token } });
    }

    update(id: bigint, data: Omit<SaveDayTrip, "share_token" | "edit_token_hash">) {
        return prisma.dayTrip.update({ where: { id }, data });
    }

    delete(id: bigint) {
        return prisma.dayTrip.delete({ where: { id } });
    }
}
