import { Request, Response } from "express";
import { liveConfig } from "@/libs/live-config";

/**
 * Display settings the public map needs. This route has no auth, so list each
 * field by hand and never return the config store itself.
 */
export function getMapConfig(_req: Request, res: Response) {
    res.json({ data: { venue_icon_size_px: liveConfig.venueIconSizePx, day_trip_enabled: liveConfig.dayTripEnabled } });
}
