import config from "@/config";
import { findConfigKey } from "@/admin/config-keys";
import { AppConfigRepository } from "@/repositories/app-config.repository";
import TLogger, { Layer } from "@/logging/logger";

/**
 * The settings core-api itself reads that an admin can override in app_configs.
 * Starts as the env value; read it at the point of use, since it can change
 * while the process runs.
 */
export const liveConfig = { nearTransitWalkMin: config.nearTransitWalkMin, venueIconSizePx: config.venueIconSizePx };

/** Config key to the field it sets. All of them are whole numbers. */
const FIELDS: Record<string, keyof typeof liveConfig> = {
    NEAR_TRANSIT_WALK_MIN: "nearTransitWalkMin",
    VENUE_ICON_SIZE_PX: "venueIconSizePx"
};
const REFRESH_MS = 60_000;

/** What a core-api key falls back to without an admin value. */
export function envDefault(key: string): { env_source: "env" | "default"; env_value: string } | null {
    const field = FIELDS[key];
    if (!field) return null;
    return { env_source: process.env[key] ? "env" : "default", env_value: String(config[field]) };
}

/** Re-reads the overrides. An unusable row falls back to env. */
export async function refreshLiveConfig(repository: Pick<AppConfigRepository, "find"> = new AppConfigRepository()): Promise<void> {
    await Promise.all(
        Object.entries(FIELDS).map(async ([key, field]) => {
            const row = await repository.find(key);
            const parsed = findConfigKey(key)!.schema.safeParse(row?.value ?? "");
            liveConfig[field] = parsed.success ? Number(parsed.data) : config[field];
        })
    );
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
