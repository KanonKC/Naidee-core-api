// Must come first: libs/prisma reads DATABASE_URL at module load.
import "dotenv/config";
import { parseArgs } from "node:util";
import { TError } from "@/errors";
import { prisma } from "@/libs/prisma";
import { IgSourcesService } from "@/services/ig-sources.service";

/**
 * Reads the display name and profile picture of every IG source from Instagram
 * again, and overwrites what is stored. Posts and sync state are not touched.
 *
 * Instagram is asked through Ingestion-Service, which is only reachable from
 * the internal network, so run it in the core-api container:
 *
 *   docker exec naidee-core-service node build/src/scripts/refresh-ig-profiles.js
 *   docker exec naidee-core-service node build/src/scripts/refresh-ig-profiles.js --missing
 */
const HELP = "Usage: npm run ig:refresh-profiles -- [--missing]   (--missing: only sources without a picture)";

/** Between two accounts, to stay gentle with Instagram's rate limit. */
const PAUSE_MS = 1_000;

type Source = { id: string; username: string; display_name: string | null; profile_image_url: string | null };

/** Whether every other account would fail the same way: dead token, rate limit, or no Ingestion-Service. */
function isHopeless(error: unknown): boolean {
    if (!(error instanceof TError)) return true;
    return error.status === 502 || ["ig_token_rejected", "ig_rate_limited"].includes(String(error.details?.code));
}

export async function refreshAll(sources: Source[], refresh: (id: string) => Promise<Source>, pauseMs = PAUSE_MS, log: (line: string) => void = console.log) {
    const result = { updated: 0, without_picture: 0, failed: 0, not_tried: 0 };
    for (const [index, source] of sources.entries()) {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
        const label = `[${index + 1}/${sources.length}] @${source.username}`;
        try {
            const saved = await refresh(source.id);
            result.updated++;
            if (!saved.profile_image_url) result.without_picture++;
            const name = saved.display_name === source.display_name ? `name unchanged (${saved.display_name})` : `name: ${source.display_name} -> ${saved.display_name}`;
            log(`${label}  ${name}, ${saved.profile_image_url ? "picture saved" : "NO PICTURE (see the Ingestion-Service log)"}`);
        } catch (error) {
            result.failed++;
            log(`${label}  FAILED: ${(error as Error).message}`);
            if (isHopeless(error)) {
                result.not_tried = sources.length - index - 1;
                log("Stopping: the other accounts would fail the same way. Fix this, then run again with --missing.");
                break;
            }
        }
    }
    return result;
}

async function main() {
    const { values: args } = parseArgs({ options: { missing: { type: "boolean", default: false }, help: { type: "boolean", default: false } } });
    if (args.help) return console.log(HELP);

    const service = new IgSourcesService();
    const sources = (await service.list()).filter((source) => !args.missing || !source.profile_image_url);
    console.log(`${sources.length} IG sources to refresh`);
    const result = await refreshAll(sources, (id) => service.refreshProfile(id, "script:refresh-ig-profiles"));
    console.log(`Done: ${result.updated} updated (${result.without_picture} without a picture), ${result.failed} failed, ${result.not_tried} not tried`);
    if (result.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
    main()
        .catch((error) => {
            console.error((error as Error).message);
            process.exitCode = 1;
        })
        .finally(() => prisma.$disconnect());
}
