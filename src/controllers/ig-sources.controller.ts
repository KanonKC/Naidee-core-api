import { Request, Response, NextFunction } from "express";
import { IgSourcesService } from "@/services/ig-sources.service";
import { liveConfig } from "@/libs/live-config";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new IgSourcesService();

const actorOf = (req: Request) => req.header("x-admin-actor")?.slice(0, 320);

export class IgSourcesController {
    async list(_req: Request, res: Response, next: NextFunction) {
        try {
            res.json({ data: await service.list(), profile_batch_size: liveConfig.igProfileBatchSize });
        } catch (error) {
            next(error);
        }
    }

    async create(req: Request, res: Response, next: NextFunction) {
        logger.setContext("igSources.create", { silent: true });
        try {
            const source = await service.create(req.body, actorOf(req));
            logger.info({ message: "IG source added", data: { id: source.id, username: source.username, actor: actorOf(req) } });
            res.status(201).json({ data: source });
        } catch (error) {
            next(error);
        }
    }

    async update(req: Request, res: Response, next: NextFunction) {
        logger.setContext("igSources.update", { silent: true });
        try {
            const source = await service.update(String(req.params.id), req.body, actorOf(req));
            logger.info({ message: "IG source updated", data: { id: source.id, changes: req.body, actor: actorOf(req) } });
            res.json({ data: source });
        } catch (error) {
            next(error);
        }
    }

    async refreshProfile(req: Request, res: Response, next: NextFunction) {
        logger.setContext("igSources.refreshProfile", { silent: true });
        try {
            const source = await service.refreshProfile(String(req.params.id), actorOf(req));
            logger.info({ message: "IG source profile refreshed", data: { id: source.id, actor: actorOf(req) } });
            res.json({ data: source });
        } catch (error) {
            next(error);
        }
    }
}
