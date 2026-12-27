import { Request, Response, NextFunction } from "express";
import { liveConfig } from "@/libs/live-config";
import { TError } from "@/errors";

/** DAY_TRIP_ENABLED off: every Day Trip endpoint answers 503, saved trips included. */
export function requireDayTrip(_req: Request, _res: Response, next: NextFunction) {
    if (liveConfig.dayTripEnabled) {
        next();
        return;
    }
    next(new TError({ message: "Day Trip is turned off", status: 503 }));
}
