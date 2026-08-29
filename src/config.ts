import type Configurations from "@/config/index";
import { configDotenv } from "dotenv";
import { makeEnvironment } from "./constants/environment";

configDotenv()

const config: Configurations = {
    env: makeEnvironment(process.env.ENV || ""),
    port: Number(process.env.PORT) || 8081,
    databaseUrl: process.env.DATABASE_URL || ""
}

export default config;
