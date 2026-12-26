// Must come first: libs/prisma reads DATABASE_URL at module load.
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseCsv, toCsv } from "@/libs/csv";
import { prisma } from "@/libs/prisma";
import { placeInside, planMerges, PlannedMerge } from "@/libs/venue-merge";
import { VenuesRepository } from "@/repositories/venues.repository";
import { venueDefaultRadius } from "@/services/venues.service";

/**
 * Folds stray venues into the venue whose radius they lie in. A dry run unless
 * --apply is given, and --apply only merges pairs listed in the approved file,
 * so nothing goes that nobody looked at.
 *
 *   npm run venues:merge                                    show the plan
 *   npm run venues:merge -- --csv plan.csv                  and save it for review
 *   npm run venues:merge -- --approved plan.csv             compare with a reviewed plan
 *   npm run venues:merge -- --approved plan.csv --apply     merge what was reviewed
 *   npm run venues:merge -- --undo 12                       put one merged venue back
 */
const HELP = "Usage: npm run venues:merge -- [--csv <out.csv>] [--approved <plan.csv> [--apply]] [--undo <merge id>]";

const HEADER = ["target_id", "target_name", "target_events", "source_id", "source_name", "source_events", "distance_m", "radius_m", "detail_text"];

const pairKey = (targetId: unknown, sourceId: unknown) => `${targetId}<-${sourceId}`;
const planKey = (merge: PlannedMerge) => pairKey(merge.target.id, merge.source.id);

/** Pairs of a reviewed plan: column 1 is the target id and column 4 the source id. */
function readApproved(path: string): Set<string> {
    const [, ...rows] = parseCsv(readFileSync(path, "utf8"));
    const pairs = rows.map((row, index) => {
        if (!/^\d+$/.test(row[0] ?? "") || !/^\d+$/.test(row[3] ?? "")) {
            throw new Error(`${path} line ${index + 2}: expected venue ids in columns 1 and 4`);
        }
        return pairKey(row[0], row[3]);
    });
    if (pairs.length === 0) throw new Error(`${path} lists no merges`);
    return new Set(pairs);
}

function describe(merge: PlannedMerge): string {
    const { target, source } = merge;
    return `  ${source.id} ${source.name} (${source.event_count} events) -> ${target.id} ${target.name}  [${Math.round(merge.distance_m)} m, radius ${merge.radius_m} m]`;
}

function print(title: string, merges: PlannedMerge[]) {
    if (merges.length === 0) return;
    console.log(`\n${title} (${merges.length}):`);
    for (const merge of merges) console.log(describe(merge));
}

async function main() {
    const { values: args } = parseArgs({
        options: {
            apply: { type: "boolean", default: false },
            approved: { type: "string" },
            csv: { type: "string" },
            undo: { type: "string" },
            help: { type: "boolean", default: false }
        }
    });
    if (args.help) return console.log(HELP);
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    console.log(`Database: ${new URL(process.env.DATABASE_URL).host}`);

    const repository = new VenuesRepository();

    if (args.undo !== undefined) {
        if (!/^\d+$/.test(args.undo)) throw new Error("--undo needs a merge id");
        const { venue, events_moved } = await repository.undoMerge(BigInt(args.undo));
        return console.log(`Restored venue ${venue.id} ${venue.name} with ${events_moved} events.`);
    }
    if (args.apply && !args.approved) throw new Error("--apply needs --approved <plan.csv>, the plan that was reviewed");

    const defaultRadius = await venueDefaultRadius();
    const venues = (await repository.list()).map(({ _count, ...venue }) => ({ ...venue, event_count: _count.events }));
    const plan = planMerges(venues, defaultRadius);
    const mains = venues.filter((venue) => venue.radius_m !== null);

    console.log(`${venues.length} venues, default radius ${defaultRadius} m`);
    console.log(`Main venues: ${mains.map((venue) => `${venue.name} ${venue.radius_m} m`).join(", ") || "none"}`);

    if (args.csv) {
        const rows = plan.map(({ target, source, distance_m, radius_m }) => [
            target.id, target.name, target.event_count,
            source.id, source.name, source.event_count,
            Math.round(distance_m), radius_m, placeInside(target, source, distance_m, defaultRadius) ?? ""
        ]);
        writeFileSync(args.csv, toCsv([HEADER, ...rows]));
        console.log(`Plan saved to ${args.csv}`);
    }

    const approved = args.approved ? readApproved(args.approved) : null;
    const ready = approved ? plan.filter((merge) => approved.has(planKey(merge))) : plan;
    print(approved ? "Approved merges" : "Would merge", ready);

    if (approved) {
        print("NOT approved, skipped", plan.filter((merge) => !approved.has(planKey(merge))));
        const planned = new Set(plan.map(planKey));
        const gone = [...approved].filter((pair) => !planned.has(pair));
        if (gone.length > 0) console.log(`\nApproved but no longer in the plan, skipped (${gone.length}): ${gone.join(", ")}`);
    }
    console.log(`\nTotal: ${ready.length} venues, ${ready.reduce((sum, merge) => sum + merge.source.event_count, 0)} events`);

    if (!args.apply) return console.log("Dry run, nothing was changed.");

    const byTarget = new Map<bigint, bigint[]>();
    for (const { target, source } of ready) byTarget.set(target.id, [...(byTarget.get(target.id) ?? []), source.id]);
    for (const [targetId, sourceIds] of byTarget) {
        for (const done of await repository.merge(targetId, sourceIds, defaultRadius, "script")) {
            console.log(`Merged ${done.source_id} ${done.source_name} into ${targetId}, ${done.events_moved} events (undo id ${done.merge_id})`);
        }
    }
    console.log("Done.");
}

main()
    .catch((error: Error) => {
        console.error(`Failed: ${error.message}`);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
