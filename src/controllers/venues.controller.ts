import { Request, Response, NextFunction } from "express";
import { VenuesService } from "@/services/venues.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new VenuesService();

export class VenuesController {
    async bulkUpdate(req: Request, res: Response, next: NextFunction) {
        logger.setContext("venues.bulkUpdate", { silent: true });
        try {
            const venues = await service.bulkUpdate(req.body);
            res.json({ data: venues });
        } catch (error) {
            next(error);
        }
    }
}
