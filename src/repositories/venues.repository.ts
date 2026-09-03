import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { NotFoundError } from "@/errors";

export interface VenueBulkUpdateItem {
    id: bigint;
    address_text?: string;
    lat?: number;
    lng?: number;
}

export class VenuesRepository {
    /**
     * Updates every venue in one transaction — either all rows apply or none do.
     * Uses an interactive transaction (not the array form) so a missing id can
     * be reported by value instead of a generic P2025.
     */
    bulkUpdate(items: VenueBulkUpdateItem[]) {
        return prisma.$transaction(async (tx) => {
            const results = [];
            for (const item of items) {
                try {
                    const updated = await tx.venue.update({
                        where: { id: item.id },
                        data: {
                            address_text: item.address_text,
                            lat: item.lat,
                            lng: item.lng
                        }
                    });
                    results.push(updated);
                } catch (error) {
                    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
                        throw new NotFoundError(`Venue not found: id=${item.id}`);
                    }
                    throw error;
                }
            }
            return results;
        });
    }
}

export type Venue = Prisma.VenueGetPayload<{}>;
