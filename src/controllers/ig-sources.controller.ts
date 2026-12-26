import { Request, Response, NextFunction } from "express";
import { IgSourcesService } from "@/services/ig-sources.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new IgSourcesService();

export class IgSourcesController {
    async list(_req: Request, res: Response, next: NextFunction) {
        try {
            res.json({ data: await service.list() });
        } catch (error) {
            next(error);
        }
    }

    async create(req: Request, res: Response, next: NextFunction) {
        logger.setContext("igSources.create", { silent: true });
        try {
            const source = await service.create(req.body);
            logger.info({ message: "IG source added", data: { id: source.id, username: source.username, actor: req.header("x-admin-actor")?.slice(0, 320) } });
            res.status(201).json({ data: source });
        } catch (error) {
            next(error);
        }
    }

    async update(req: Request, res: Response, next: NextFunction) {
        logger.setContext("igSources.update", { silent: true });
        try {
            const source = await service.update(String(req.params.id), req.body);
            logger.info({ message: "IG source updated", data: { id: source.id, changes: req.body, actor: req.header("x-admin-actor")?.slice(0, 320) } });
            res.json({ data: source });
        } catch (error) {
            next(error);
        }
    }
}
