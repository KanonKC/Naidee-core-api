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
    nearTransitWalkMin: Number(process.env.NEAR_TRANSIT_WALK_MIN) || 10
}

export default config;
