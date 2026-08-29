import "dotenv/config";
import config from "@/config";
import { prisma } from "@/libs/prisma";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.OTHER);

/**
 * Core-Service is the schema owner for the Event platform. For now it only
 * verifies that it can reach the database it migrates; the HTTP API layer
 * (controllers / services / repositories) lands in a later phase.
 */
async function main() {
    logger.setContext("core.bootstrap");

    if (!config.databaseUrl) {
        logger.error({ message: "DATABASE_URL is not set" });
        process.exit(1);
    }

    try {
        await prisma.$queryRaw`SELECT 1`;
        logger.info({ message: "Database reachable", data: { env: config.env } });
    } catch (error) {
        logger.error({ message: "Database unreachable", error: error as Error });
        process.exit(1);
    }

    await prisma.$disconnect();
}

main();
