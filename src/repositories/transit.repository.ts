import { prisma } from "@/libs/prisma";
import type { RailLink, RailStation } from "@/libs/travel/rail-network";

export interface StationPoint extends RailStation {
    lat: number;
    lng: number;
}

/** A stored venue to station walk (venue_transit). */
export interface VenueStationWalk {
    venue_id: bigint;
    station_id: bigint;
    walk_min: number;
}

/** Reads the rail network Ingestion writes. Core never writes these tables. */
export class TransitRepository {
    async stations(): Promise<StationPoint[]> {
        return prisma.transitStation.findMany({ select: { id: true, name: true, name_th: true, line: true, lat: true, lng: true } });
    }

    async links(): Promise<RailLink[]> {
        return prisma.transitLink.findMany({ select: { from_station_id: true, to_station_id: true, kind: true, distance_m: true } });
    }

    async venueWalks(venueIds: bigint[]): Promise<VenueStationWalk[]> {
        if (venueIds.length === 0) return [];
        return prisma.venueTransit.findMany({
            where: { venue_id: { in: venueIds } },
            select: { venue_id: true, station_id: true, walk_min: true }
        });
    }
}
