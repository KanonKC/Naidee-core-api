import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { NotFoundError } from "@/errors";

export interface VenueBulkUpdateItem {
    id: bigint;
    name?: string;
    name_th?: string | null;
    address_text?: string | null;
    lat?: number | null;
    lng?: number | null;
    marker_icon?: string | null;
}

/**
 * Mirrors Ingestion-Service's normalizeVenueName (venue.go): lowercase,
 * collapse whitespace, trim trailing punctuation/space. Kept in sync by hand —
 * a name edited here must still match the same normalized key that venue
 * resolution looks up during ingestion.
 */
function normalizeVenueName(raw: string): string {
    const collapsed = raw.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
    return collapsed.replace(/[\s\p{P}]+$/gu, "");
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
                // New coordinates make the stored station matches stale. Dropping them and
                // clearing transit_tagged_at queues the venue for Ingestion's next tagging pass.
                const moved = item.lat !== undefined || item.lng !== undefined;
                if (moved) {
                    await tx.venueTransit.deleteMany({ where: { venue_id: item.id } });
                }
                try {
                    const updated = await tx.venue.update({
                        where: { id: item.id },
                        data: {
                            name: item.name,
                            name_normalized: item.name !== undefined ? normalizeVenueName(item.name) : undefined,
                            name_th: item.name_th,
                            address_text: item.address_text,
                            lat: item.lat,
                            lng: item.lng,
                            marker_icon: item.marker_icon,
                            transit_tagged_at: moved ? null : undefined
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
