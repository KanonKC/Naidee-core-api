import { Request, Response, NextFunction } from "express";
import { FoodPlacesService } from "@/services/food-places.service";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.CONTROLLER);
const service = new FoodPlacesService();

type Handler = (req: Request, res: Response) => Promise<void>;

function wrap(handler: Handler) {
    return (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);
}

const actor = (req: Request) => req.header("x-admin-actor")?.slice(0, 320);

export const FoodPlacesController = {
    list: wrap(async (req, res) => {
        const { categories, near_transit: nearTransit } = req.query;
        res.json({
            data: await service.list({
                categories: typeof categories === "string" ? categories.split(",").filter(Boolean) : undefined,
                nearTransit: nearTransit === "true" || nearTransit === "1"
            })
        });
    }),
    getById: wrap(async (req, res) => {
        res.json({ data: await service.getById(String(req.params.id)) });
    }),

    adminList: wrap(async (_req, res) => {
        res.json({ data: await service.listForAdmin() });
    }),
    adminGet: wrap(async (req, res) => {
        res.json({ data: await service.getForAdmin(String(req.params.id)) });
    }),
    adminUpdate: wrap(async (req, res) => {
        const place = await service.update(String(req.params.id), req.body);
        logger.setContext("foodPlaces.update", { silent: true });
        logger.info({ message: "Food place updated", data: { id: place.id, changes: req.body, actor: actor(req) } });
        res.json({ data: place });
    }),
    adminMerge: wrap(async (req, res) => {
        const place = await service.merge(req.body);
        logger.setContext("foodPlaces.merge", { silent: true });
        logger.info({ message: "Food places merged", data: { target_id: place.id, source_id: String(req.body.source_id), actor: actor(req) } });
        res.json({ data: place });
    })
};
