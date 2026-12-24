import config from "@/config";
import { findConfigKey } from "@/admin/config-keys";
import { AppConfigRepository } from "@/repositories/app-config.repository";
import TLogger, { Layer } from "@/logging/logger";

/**
 * The settings core-api itself reads that an admin can override in app_configs.
 * Starts as the env value; read it at the point of use, since it can change
 * while the process runs.
 */
export const liveConfig = { nearTransitWalkMin: config.nearTransitWalkMin };

const KEY = "NEAR_TRANSIT_WALK_MIN";
const REFRESH_MS = 60_000;

/** What a core-api key falls back to without an admin value. */
export function envDefault(key: string): { env_source: "env" | "default"; env_value: string } | null {
    if (key !== KEY) return null;
    return { env_source: process.env[KEY] ? "env" : "default", env_value: String(config.nearTransitWalkMin) };
}

/** Re-reads the overrides. An unusable row falls back to env. */
export async function refreshLiveConfig(repository: Pick<AppConfigRepository, "find"> = new AppConfigRepository()): Promise<void> {
    const row = await repository.find(KEY);
    const parsed = findConfigKey(KEY)!.schema.safeParse(row?.value ?? "");
    liveConfig.nearTransitWalkMin = parsed.success ? Number(parsed.data) : config.nearTransitWalkMin;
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
