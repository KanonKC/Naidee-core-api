import { Request, Response, NextFunction } from "express";
import { VenuesService } from "@/services/venues.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new VenuesService();

export class VenuesController {
    async list(_req: Request, res: Response, next: NextFunction) {
        try {
            res.json(await service.list());
        } catch (error) {
            next(error);
        }
    }

    async bulkUpdate(req: Request, res: Response, next: NextFunction) {
        logger.setContext("venues.bulkUpdate", { silent: true });
        try {
            const venues = await service.bulkUpdate(req.body, req.header("x-admin-actor")?.slice(0, 320));
            res.json({ data: venues });
        } catch (error) {
            next(error);
        }
    }

    async merge(req: Request, res: Response, next: NextFunction) {
        logger.setContext("venues.merge", { silent: true });
        try {
            const merged = await service.merge(req.body, req.header("x-admin-actor")?.slice(0, 320));
            logger.info({ message: "Venues merged", data: { target_id: String(req.body.target_id), merged } });
            res.json({ data: merged });
        } catch (error) {
            next(error);
        }
    }

    async removeAlias(req: Request, res: Response, next: NextFunction) {
        try {
            await service.removeAlias(String(req.params.id), String(req.params.aliasId));
            res.json({ ok: true });
        } catch (error) {
            next(error);
        }
    }
}
