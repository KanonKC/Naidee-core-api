import { Request, Response, NextFunction } from "express";
import { EventsService } from "@/services/events.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new EventsService();

export class EventsController {
    async list(req: Request, res: Response, next: NextFunction) {
        logger.setContext("events.list", { silent: true });
        try {
            const query = req.query as Record<string, unknown>;
            const events = await service.list({
                from: typeof query.from === "string" ? query.from : undefined,
                to: typeof query.to === "string" ? query.to : undefined,
                categories:
                    typeof query.categories === "string" && query.categories.length > 0
                        ? query.categories.split(",").filter(Boolean)
                        : undefined,
                nearTransit: query.near_transit === "true" || query.near_transit === "1"
            });
            res.json({ data: events });
        } catch (error) {
            next(error);
        }
    }

    async getById(req: Request, res: Response, next: NextFunction) {
        logger.setContext("events.getById", { silent: true });
        try {
            const event = await service.getById(String(req.params.id));
            res.json({ data: event });
        } catch (error) {
            next(error);
        }
    }
}
