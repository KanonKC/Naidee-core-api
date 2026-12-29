import type Configurations from "@/config/index";
import { configDotenv } from "dotenv";
import { makeEnvironment } from "./constants/environment";

configDotenv()

const config: Configurations = {
    env: makeEnvironment(process.env.ENV || ""),
    port: Number(process.env.PORT) || 8091,
    databaseUrl: process.env.DATABASE_URL || "",
    frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:3000",
    adminApiKey: process.env.ADMIN_API_KEY || "",
    ingestionBaseUrl: (process.env.INGESTION_BASE_URL || "http://localhost:8082").replace(/\/+$/, ""),
    ingestionAdminApiKey: process.env.INGESTION_ADMIN_API_KEY || "",
    configEncryptionKey: process.env.CONFIG_ENCRYPTION_KEY || "",
    nearTransitWalkMin: Number(process.env.NEAR_TRANSIT_WALK_MIN) || 10,
    venueIconSizePx: Number(process.env.VENUE_ICON_SIZE_PX) || 32,
    igProfileBatchSize: Number(process.env.IG_PROFILE_BATCH_SIZE) || 10,
    osrmBaseUrl: (process.env.OSRM_BASE_URL || "").replace(/\/+$/, ""),
    dayTripEnabled: (process.env.DAY_TRIP_ENABLED ?? "true").trim().toLowerCase() !== "false",
    metaAppId: (process.env.META_APP_ID || "").trim(),
    metaAppSecret: (process.env.META_APP_SECRET || "").trim()
}

export default config;
