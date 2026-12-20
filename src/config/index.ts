import { Environment } from "@/constants/environment";

export default interface Configurations {
    env: Environment;
    port: number;
    databaseUrl: string;
    frontendOrigin: string;
    adminApiKey: string;
    /** A venue counts as "near BTS/MRT" when a station is at most this many walking minutes away. */
    nearTransitWalkMin: number;
}
