import { BadRequestError } from "@/errors";
import { findConfigKey } from "@/admin/config-keys";
import { AppConfigRepository } from "@/repositories/app-config.repository";
import { VenuesRepository, VenueBulkUpdateItem, Venue, VenueWithDetail } from "@/repositories/venues.repository";
import { venueBulkUpdateSchema, venueMergeSchema } from "@/schemas/venue.schema";

/** Same default as VENUE_DEFAULT_RADIUS_M in Ingestion-Service. */
const DEFAULT_RADIUS_M = 10;

/**
 * The radius of venues that have none of their own. Ingestion-Service owns the
 * setting; only the admin value is visible here, not an env var set over there.
 */
export async function venueDefaultRadius(configs: Pick<AppConfigRepository, "find"> = new AppConfigRepository()): Promise<number> {
    const row = await configs.find("VENUE_DEFAULT_RADIUS_M");
    const parsed = findConfigKey("VENUE_DEFAULT_RADIUS_M")!.schema.safeParse(row?.value ?? "");
    return parsed.success ? Number(parsed.data) : DEFAULT_RADIUS_M;
}

function serializeVenue(venue: Venue) {
    return {
        id: venue.id.toString(),
        name: venue.name,
        name_th: venue.name_th,
        address_text: venue.address_text,
        lat: venue.lat,
        lng: venue.lng,
        marker_icon: venue.marker_icon,
        radius_m: venue.radius_m
    };
}

function serializeDetail(venue: VenueWithDetail) {
    return {
        ...serializeVenue(venue),
        event_count: venue._count.events,
        aliases: venue.aliases.map((alias) => ({ id: alias.id.toString(), name: alias.name, detail_text: alias.detail_text }))
    };
}

function parseId(value: string, what: string): bigint {
    if (!/^\d{1,18}$/.test(value)) throw new BadRequestError(`Invalid ${what} id: ${value}`);
    return BigInt(value);
}

export class VenuesService {
    private readonly repository: VenuesRepository;

    constructor(repository: VenuesRepository = new VenuesRepository()) {
        this.repository = repository;
    }

    async list() {
        const [venues, defaultRadius] = await Promise.all([this.repository.list(), venueDefaultRadius()]);
        return { default_radius_m: defaultRadius, data: venues.map(serializeDetail) };
    }

    async bulkUpdate(body: unknown, actor: string | undefined) {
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
            items.push({ ...item, id: parseId(idStr, "venue") });
        }

        const updated = await this.repository.bulkUpdate(items, actor ?? null);
        return updated.map(serializeVenue);
    }

    async merge(body: unknown, actor: string | undefined) {
        const parsed = venueMergeSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }
        const { target_id, source_ids } = parsed.data;
        const merged = await this.repository.merge(BigInt(target_id), source_ids.map(BigInt), await venueDefaultRadius(), actor ?? null);
        return merged.map((row) => ({ ...row, merge_id: row.merge_id.toString(), source_id: row.source_id.toString() }));
    }

    async removeAlias(venueId: string, aliasId: string): Promise<void> {
        await this.repository.removeAlias(parseId(venueId, "venue"), parseId(aliasId, "alias"));
    }
}
