import { prisma } from "@/libs/prisma";
import { Prisma } from "../../generated/prisma/client";
import { BadRequestError, ConflictError, NotFoundError } from "@/errors";
import { venueCorrections } from "@/libs/corrections";
import { writeCorrections } from "@/repositories/correction-logs.repository";
import { distanceMeters, normalizeVenueName, placeInside } from "@/libs/venue-merge";

export interface VenueBulkUpdateItem {
    id: bigint;
    name?: string;
    name_th?: string | null;
    address_text?: string | null;
    lat?: number | null;
    lng?: number | null;
    marker_icon?: string | null;
    radius_m?: number | null;
}

export interface VenueMergeResult {
    merge_id: bigint;
    source_id: bigint;
    source_name: string;
    events_moved: number;
}

/** What venue_merges.snapshot holds. Ids are strings because JSON has no BigInt. */
interface MergeSnapshot {
    venue: Record<string, unknown>;
    aliases: { name: string; name_normalized: string; detail_text: string | null }[];
    event_ids: string[];
    /** Events whose empty address_detail was filled with the source's name. */
    detail_event_ids: string[];
}

type Tx = Prisma.TransactionClient;

const TRANSACTION = { timeout: 30_000 };

/** Locks the venues so a concurrent edit or merge waits, and fails on a missing id. */
async function lockVenues(tx: Tx, ids: bigint[]) {
    await tx.$queryRaw`SELECT id FROM venues WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const venues = await tx.venue.findMany({ where: { id: { in: ids } }, include: { aliases: true } });
    const byId = new Map(venues.map((venue) => [venue.id, venue]));
    for (const id of ids) {
        if (!byId.has(id)) throw new NotFoundError(`Venue not found: id=${id}`);
    }
    return byId;
}

/** Fails when another venue than `ownId` goes by the name. */
async function assertNameFree(tx: Tx, name: string, normalized: string, ownId?: bigint): Promise<void> {
    const [sameName, sameAlias] = await Promise.all([
        tx.venue.findUnique({ where: { name_normalized: normalized } }),
        tx.venueAlias.findUnique({ where: { name_normalized: normalized }, include: { venue: true } })
    ]);
    const other = sameName ?? (sameAlias && sameAlias.venue_id !== ownId ? sameAlias.venue : null);
    if (other) {
        throw new ConflictError(`"${name}" already belongs to venue ${other.id} (${other.name})`, {
            code: "venue_name_taken",
            venue: { id: other.id.toString(), name: other.name }
        });
    }
}

/**
 * Renaming keeps the old name as an alias. Without it the next post that uses
 * the old name would not find this venue and would create a second one.
 */
async function rename(tx: Tx, id: bigint, name: string): Promise<string> {
    const normalized = normalizeVenueName(name);
    if (!normalized) throw new BadRequestError("name must contain letters or digits");

    const current = (await lockVenues(tx, [id])).get(id)!;
    if (normalized === current.name_normalized) return normalized;

    await assertNameFree(tx, name, normalized, id);

    await tx.venueAlias.deleteMany({ where: { name_normalized: normalized } });
    await tx.venueAlias.upsert({
        where: { name_normalized: current.name_normalized },
        create: { venue_id: id, name: current.name, name_normalized: current.name_normalized },
        update: { venue_id: id, name: current.name, detail_text: null }
    });
    return normalized;
}

/** Applies one edit and returns the venue as it was and as it is. */
export async function updateVenue(tx: Tx, item: VenueBulkUpdateItem): Promise<{ before: Venue; after: Venue }> {
    const { aliases: _aliases, ...before } = (await lockVenues(tx, [item.id])).get(item.id)!;
    const nameNormalized = item.name !== undefined ? await rename(tx, item.id, item.name) : undefined;
    // New coordinates make the stored station matches stale. Dropping them and
    // clearing transit_tagged_at queues the venue for Ingestion's next tagging pass.
    const moved = item.lat !== undefined || item.lng !== undefined;
    if (moved) {
        await tx.venueTransit.deleteMany({ where: { venue_id: item.id } });
    }
    const after = await tx.venue.update({
        where: { id: item.id },
        data: {
            name: item.name,
            name_normalized: nameNormalized,
            name_th: item.name_th,
            address_text: item.address_text,
            lat: item.lat,
            lng: item.lng,
            marker_icon: item.marker_icon,
            radius_m: item.radius_m,
            transit_tagged_at: moved ? null : undefined
        }
    });
    return { before, after };
}

export type NewVenue = Pick<Venue, "name" | "name_th" | "address_text" | "lat" | "lng">;

/** A venue an admin adds by hand. Ingestion matches its stations on its next run. */
export async function createVenue(tx: Tx, venue: NewVenue): Promise<Venue> {
    const normalized = normalizeVenueName(venue.name);
    if (!normalized) throw new BadRequestError("name must contain letters or digits");
    await assertNameFree(tx, venue.name, normalized);
    return tx.venue.create({ data: { ...venue, name_normalized: normalized } });
}

export class VenuesRepository {
    /** Every venue, the ones with most events first. A few hundred rows, so no paging. */
    list() {
        return prisma.venue.findMany({
            include: { aliases: { orderBy: { id: "asc" } }, _count: { select: { events: true } } },
            orderBy: [{ events: { _count: "desc" } }, { id: "asc" }]
        });
    }

    /**
     * Updates every venue in one transaction, all rows or none, and logs what
     * each edit corrected.
     */
    bulkUpdate(items: VenueBulkUpdateItem[], actor: string | null) {
        return prisma.$transaction(async (tx) => {
            const results = [];
            for (const item of items) {
                const { before, after } = await updateVenue(tx, item);
                await writeCorrections(tx, venueCorrections(before, after, null), { actor });
                results.push(after);
            }
            return results;
        }, TRANSACTION);
    }

    /**
     * Folds the sources into the target, all or nothing: events move over, the
     * sources' names become aliases of the target, and the source rows go. Each
     * source leaves a venue_merges row that undoMerge can restore it from.
     */
    merge(targetId: bigint, sourceIds: bigint[], defaultRadius: number, actor: string | null): Promise<VenueMergeResult[]> {
        return prisma.$transaction(async (tx) => {
            const venues = await lockVenues(tx, [targetId, ...sourceIds]);
            const target = venues.get(targetId)!;
            const results: VenueMergeResult[] = [];

            for (const sourceId of sourceIds) {
                const source = venues.get(sourceId)!;
                const { aliases, ...row } = source;
                const targetPin = target.lat !== null && target.lng !== null ? { lat: target.lat, lng: target.lng } : null;
                const sourcePin = source.lat !== null && source.lng !== null ? { lat: source.lat, lng: source.lng } : null;
                if (sourcePin && !targetPin) {
                    // The events would drop off the map with the source's pin.
                    throw new BadRequestError(`Venue ${target.id} (${target.name}) has no pin but ${source.id} (${source.name}) does: merge the other way round, or set the pin first`);
                }

                const distance = targetPin && sourcePin ? distanceMeters(targetPin, sourcePin) : null;
                const detail = placeInside(target, source, distance, defaultRadius);
                const events = await tx.event.findMany({ where: { venue_id: sourceId }, select: { id: true, address_detail: true } });
                const detailIds = detail ? events.filter((event) => !event.address_detail).map((event) => event.id) : [];

                const snapshot: MergeSnapshot = {
                    venue: { ...row, id: row.id.toString() },
                    aliases: aliases.map(({ name, name_normalized, detail_text }) => ({ name, name_normalized, detail_text })),
                    event_ids: events.map((event) => event.id.toString()),
                    detail_event_ids: detailIds.map(String)
                };
                const merge = await tx.venueMerge.create({
                    data: {
                        source_venue_id: sourceId,
                        source_name: source.name,
                        target_venue_id: targetId,
                        // Dates become ISO strings, which is what undoMerge reads back.
                        snapshot: JSON.parse(JSON.stringify(snapshot)) as Prisma.InputJsonObject,
                        actor
                    }
                });

                if (detail) {
                    await tx.event.updateMany({ where: { id: { in: detailIds } }, data: { address_detail: detail } });
                    await tx.venueAlias.updateMany({ where: { venue_id: sourceId, detail_text: null }, data: { detail_text: detail } });
                }
                await tx.event.updateMany({ where: { venue_id: sourceId }, data: { venue_id: targetId } });
                await tx.venueAlias.updateMany({ where: { venue_id: sourceId }, data: { venue_id: targetId } });
                await tx.venueAlias.upsert({
                    where: { name_normalized: source.name_normalized },
                    create: { venue_id: targetId, name: source.name, name_normalized: source.name_normalized, detail_text: detail },
                    update: { venue_id: targetId, name: source.name, detail_text: detail }
                });
                await tx.venue.delete({ where: { id: sourceId } });

                results.push({ merge_id: merge.id, source_id: sourceId, source_name: source.name, events_moved: events.length });
            }
            return results;
        }, TRANSACTION);
    }

    /**
     * Puts a merged venue back under its old id, with its names and the events
     * that are still on the target. Station matches are recomputed by Ingestion.
     */
    undoMerge(mergeId: bigint) {
        return prisma.$transaction(async (tx) => {
            const merge = await tx.venueMerge.findUnique({ where: { id: mergeId } });
            if (!merge) throw new NotFoundError(`Merge not found: id=${mergeId}`);
            if (merge.undone_at) throw new ConflictError(`Merge ${mergeId} was already undone`);
            if (!(await tx.venue.findUnique({ where: { id: merge.target_venue_id } }))) {
                throw new ConflictError(`Venue ${merge.target_venue_id} no longer exists: undo the merge that removed it first`);
            }

            const snapshot = merge.snapshot as unknown as MergeSnapshot;
            const { id, ...columns } = snapshot.venue as { id: string; name_normalized: string };
            const names = [columns.name_normalized, ...snapshot.aliases.map((alias) => alias.name_normalized)];
            await tx.venueAlias.deleteMany({ where: { venue_id: merge.target_venue_id, name_normalized: { in: names } } });
            const venue = await tx.venue.create({
                data: {
                    ...(columns as unknown as Prisma.VenueUncheckedCreateInput),
                    id: BigInt(id),
                    transit_tagged_at: null,
                    aliases: { create: snapshot.aliases }
                }
            });

            const back = { venue_id: merge.target_venue_id };
            await tx.event.updateMany({ where: { ...back, id: { in: snapshot.detail_event_ids.map(BigInt) } }, data: { address_detail: null } });
            const moved = await tx.event.updateMany({ where: { ...back, id: { in: snapshot.event_ids.map(BigInt) } }, data: { venue_id: venue.id } });
            await tx.venueMerge.update({ where: { id: mergeId }, data: { undone_at: new Date() } });
            return { venue, events_moved: moved.count };
        }, TRANSACTION);
    }

    /** Forgets another name of the venue, for one that was matched by mistake. */
    async removeAlias(venueId: bigint, aliasId: bigint): Promise<void> {
        const removed = await prisma.venueAlias.deleteMany({ where: { id: aliasId, venue_id: venueId } });
        if (removed.count === 0) throw new NotFoundError(`Alias not found: id=${aliasId}`);
    }
}

export type Venue = Prisma.VenueGetPayload<{}>;
export type VenueWithDetail = Awaited<ReturnType<VenuesRepository["list"]>>[number];
