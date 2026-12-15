import { BadRequestError } from "@/errors";
import { VenuesRepository, VenueBulkUpdateItem, Venue } from "@/repositories/venues.repository";
import { venueBulkUpdateSchema } from "@/schemas/venue.schema";

function serializeVenue(venue: Venue) {
    return {
        id: venue.id.toString(),
        name: venue.name,
        name_th: venue.name_th,
        address_text: venue.address_text,
        lat: venue.lat,
        lng: venue.lng,
        marker_icon: venue.marker_icon
    };
}

export class VenuesService {
    private readonly repository: VenuesRepository;

    constructor(repository: VenuesRepository = new VenuesRepository()) {
        this.repository = repository;
    }

    async bulkUpdate(body: unknown) {
        const parsed = venueBulkUpdateSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }

        const items: VenueBulkUpdateItem[] = [];
        const seenIds = new Set<string>();
        for (const item of parsed.data.data) {
            const idStr = String(item.id);
            if (seenIds.has(idStr)) {
                throw new BadRequestError(`Duplicate venue id: ${idStr}`);
            }
            seenIds.add(idStr);

            let id: bigint;
            try {
                id = BigInt(item.id);
            } catch {
                throw new BadRequestError(`Invalid venue id: ${idStr}`);
            }

            items.push({
                id,
                name: item.name,
                name_th: item.name_th,
                address_text: item.address_text,
                lat: item.lat,
                lng: item.lng,
                marker_icon: item.marker_icon
            });
        }

        const updated = await this.repository.bulkUpdate(items);
        return updated.map(serializeVenue);
    }
}
