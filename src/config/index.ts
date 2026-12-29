import { Environment } from "@/constants/environment";

export default interface Configurations {
    env: Environment;
    port: number;
    databaseUrl: string;
    frontendOrigin: string;
    adminApiKey: string;
    /** Ingestion-Service base URL on the internal network, e.g. http://ingestion:8082 */
    ingestionBaseUrl: string;
    /** Ingestion-Service's own ADMIN_API_KEY. */
    ingestionAdminApiKey: string;
    /** base64 of 32 bytes. Encrypts secrets in app_configs; must equal Ingestion-Service's. */
    configEncryptionKey: string;
    /** A venue counts as "near BTS/MRT" when a station is at most this many walking minutes away. */
    nearTransitWalkMin: number;
    /** Height in px of a venue's own icon on the public map. */
    venueIconSizePx: number;
    /** How many IG sources the admin page refreshes from Instagram at once. Admin value in app_configs wins. */
    igProfileBatchSize: number;
    /** Self-hosted OSRM for walking times; empty = straight-line estimate. Admin value in app_configs wins. */
    osrmBaseUrl: string;
    /** Whether Day Trip is open to the public. Admin value in app_configs wins. */
    dayTripEnabled: boolean;
    /** The Meta app that exchanges Instagram tokens for 60-day ones. Admin values in app_configs win. */
    metaAppId: string;
    metaAppSecret: string;
}
