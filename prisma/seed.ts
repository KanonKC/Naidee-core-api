// Must come first: libs/prisma reads DATABASE_URL at module load, so .env has
// to be in the environment before that import is evaluated.
import "dotenv/config";
import { prisma } from "../src/libs/prisma";
import TLogger, { Layer } from "../src/logging/logger";

const logger = new TLogger(Layer.SCRIPT);

/**
 * Initial Instagram whitelist — Bangkok art/culture/event venues that run
 * IG Business or Creator accounts (required by the Business Discovery API).
 */
const igSources: { username: string; display_name: string }[] = [
    { username: "bacc_bangkok", display_name: "Bangkok Art and Culture Centre" },
    { username: "museumsiam", display_name: "Museum Siam" },
    { username: "tcdc_thailand", display_name: "TCDC Thailand" },
    { username: "thecommonsbkk", display_name: "The Commons" },
    { username: "warehouse30bkk", display_name: "Warehouse 30" },
    { username: "rivercitybangkok", display_name: "River City Bangkok" }
];

async function main() {
    logger.setContext("script.seed.igSources");

    // Without this the pg driver silently falls back to libpq defaults and the
    // seed lands in some other database — or none — while looking successful.
    if (!process.env.DATABASE_URL) {
        logger.error({ message: "DATABASE_URL is not set. Create a .env file (see .env.example) before seeding." });
        process.exit(1);
    }

    for (const source of igSources) {
        await prisma.igSource.upsert({
            where: { username: source.username },
            update: { display_name: source.display_name },
            create: {
                username: source.username,
                display_name: source.display_name
            }
        });
    }

    logger.info({ message: "Seeded ig_sources", data: { count: igSources.length } });
}

main()
    .then(async () => {
        await prisma.$disconnect();
    })
    .catch(async (error) => {
        logger.error({ message: "Seed failed", error: error as Error });
        await prisma.$disconnect();
        process.exit(1);
    });
