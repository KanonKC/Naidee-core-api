import { Request, Response, NextFunction, RequestHandler } from "express";
import { DayTripService } from "@/services/day-trip.service";

const service = new DayTripService();
const EDIT_TOKEN_HEADER = "x-edit-token";

const wrap =
    (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    (req, res, next: NextFunction) =>
        fn(req, res).catch(next);

const list = (value: unknown): string[] =>
    typeof value === "string" && value.length > 0 ? value.split(",").filter((v) => /^\d{1,19}$/.test(v)).slice(0, 50) : [];

export const DayTripsController = {
    plan: wrap(async (req, res) => {
        res.json({ data: await service.plan(req.body) });
    }),
    alternatives: wrap(async (req, res) => {
        res.json({ data: await service.alternatives(req.body) });
    }),
    substitutes: wrap(async (req, res) => {
        const date = typeof req.query.date === "string" ? req.query.date : "";
        res.json({ data: await service.substitutes(String(req.params.eventId), date, list(req.query.exclude)) });
    }),
    save: wrap(async (req, res) => {
        res.status(201).json({ data: await service.save(req.body) });
    }),
    get: wrap(async (req, res) => {
        res.json({ data: await service.get(String(req.params.token)) });
    }),
    update: wrap(async (req, res) => {
        res.json({ data: await service.update(String(req.params.token), req.header(EDIT_TOKEN_HEADER), req.body) });
    }),
    remove: wrap(async (req, res) => {
        await service.remove(String(req.params.token), req.header(EDIT_TOKEN_HEADER));
        res.status(204).end();
    })
};
