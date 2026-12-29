import config from "@/config";
import { findConfigKey } from "@/admin/config-keys";
import { mask } from "@/libs/secret-box";
import { AppConfigRepository } from "@/repositories/app-config.repository";
import TLogger, { Layer } from "@/logging/logger";

/**
 * The settings core-api itself reads that an admin can override in app_configs.
 * Starts as the env value; read it at the point of use, since it can change
 * while the process runs.
 */
export const liveConfig = {
    nearTransitWalkMin: config.nearTransitWalkMin,
    venueIconSizePx: config.venueIconSizePx,
    igProfileBatchSize: config.igProfileBatchSize,
    osrmBaseUrl: config.osrmBaseUrl,
    dayTripEnabled: config.dayTripEnabled
};

/** On/off switches: config key to field. */
const FLAGS: Record<string, "dayTripEnabled"> = {
    DAY_TRIP_ENABLED: "dayTripEnabled"
};

/** Config key to the field it sets. All of them are whole numbers. */
const FIELDS: Record<string, "nearTransitWalkMin" | "venueIconSizePx" | "igProfileBatchSize"> = {
    NEAR_TRANSIT_WALK_MIN: "nearTransitWalkMin",
    VENUE_ICON_SIZE_PX: "venueIconSizePx",
    IG_PROFILE_BATCH_SIZE: "igProfileBatchSize"
};
/** Read from app_configs at the moment they are used, so they have no live copy. */
const ON_DEMAND: Record<string, "metaAppId" | "metaAppSecret"> = {
    META_APP_ID: "metaAppId",
    META_APP_SECRET: "metaAppSecret"
};
const REFRESH_MS = 60_000;

/** The env value of an on-demand key in full. Never log or list it: envDefault masks secrets. */
export function envValue(key: string): string {
    const field = ON_DEMAND[key];
    return field ? config[field] : "";
}

/** What a core-api key falls back to without an admin value. Secrets are masked. */
export function envDefault(key: string): { env_source: "env" | "default" | "unset"; env_value: string } | null {
    if (ON_DEMAND[key]) {
        const value = envValue(key);
        return { env_source: value ? "env" : "unset", env_value: findConfigKey(key)?.secret ? mask(value) : value };
    }
    const field = FIELDS[key] ?? FLAGS[key];
    if (!field) return null;
    return { env_source: process.env[key] ? "env" : "default", env_value: String(config[field]) };
}

/** Re-reads the overrides. An unusable row falls back to env. */
export async function refreshLiveConfig(repository: Pick<AppConfigRepository, "find"> = new AppConfigRepository()): Promise<void> {
    await Promise.all([
        ...Object.entries(FIELDS).map(async ([key, field]) => {
            const row = await repository.find(key);
            const parsed = findConfigKey(key)!.schema.safeParse(row?.value ?? "");
            liveConfig[field] = parsed.success ? Number(parsed.data) : config[field];
        }),
        ...Object.entries(FLAGS).map(async ([key, field]) => {
            const row = await repository.find(key);
            const parsed = findConfigKey(key)!.schema.safeParse(row?.value ?? "");
            liveConfig[field] = row && parsed.success ? parsed.data.trim().toLowerCase() === "true" : config[field];
        }),
        // Owned by Ingestion (its walking times), and read here too so Day Trip
        // walks the same streets. The admin value wins, then core-api's env.
        (async () => {
            const row = await repository.find("OSRM_BASE_URL");
            const parsed = findConfigKey("OSRM_BASE_URL")!.schema.safeParse(row?.value ?? "");
            liveConfig.osrmBaseUrl = row && parsed.success ? String(parsed.data).replace(/\/+$/, "") : config.osrmBaseUrl;
        })()
    ]);
}

/**
 * Loads the overrides at boot and keeps them fresh. Saving in the admin also
 * refreshes at once; the interval covers other replicas and direct DB edits. A
 * failed read keeps the values in force, so the public API never depends on it.
 */
export async function startLiveConfig(): Promise<void> {
    const refresh = () =>
        refreshLiveConfig().catch((error: Error) => {
            new TLogger(Layer.OTHER).setContext("liveConfig.refresh", { silent: true }).warn({ message: "Could not read app_configs, keeping current values", error });
        });
    await refresh();
    setInterval(refresh, REFRESH_MS).unref();
}
