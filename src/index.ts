import "dotenv/config";
import express from "express";
import cors from "cors";
import config from "@/config";
import { prisma } from "@/libs/prisma";
import TLogger, { Layer } from "@/logging/logger";
import routes from "@/routes";
import { errorHandler } from "@/middleware/error-handler";
import { isValidEncryptionKey } from "@/libs/secret-box";
import { startLiveConfig } from "@/libs/live-config";

const logger = new TLogger(Layer.OTHER);

/**
 * Core-Service is the schema owner for the Event platform. It also serves the
 * public read API (controllers → services → repositories) that the Frontend
 * consumes.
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

    if (!config.ingestionAdminApiKey) {
        logger.warn({ message: "INGESTION_ADMIN_API_KEY is not set: admin run triggers and config reloads will fail" });
    }
    if (config.configEncryptionKey && !isValidEncryptionKey(config.configEncryptionKey)) {
        logger.error({ message: "CONFIG_ENCRYPTION_KEY must be base64 of 32 bytes" });
        process.exit(1);
    }

    await startLiveConfig();

    const app = express();
    app.use(cors({ origin: config.frontendOrigin }));
    app.use(express.json());
    app.use("/api", routes);
    app.use(errorHandler);

    app.listen(config.port, () => {
        console.log(`Server is listening at port: ${config.port}`)
        logger.info({ message: "Core-Service listening", data: { port: config.port } });
    });
}

main();
