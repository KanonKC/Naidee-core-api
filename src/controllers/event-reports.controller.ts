import { Request, Response, NextFunction } from "express";
import { EventReportsService } from "@/services/event-reports.service";

const service = new EventReportsService();

const actor = (req: Request) => req.header("x-admin-actor")?.slice(0, 320);

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
    return (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);
}

export const EventReportsController = {
    create: wrap(async (req, res) => {
        await service.create(String(req.params.id), req.body);
        res.status(201).json({ ok: true });
    }),
    list: wrap(async (req, res) => {
        res.json({ data: await service.list(req.query.status) });
    }),
    summary: wrap(async (_req, res) => {
        res.json(await service.summary());
    }),
    updateEvent: wrap(async (req, res) => {
        await service.correct(String(req.params.id), req.body, actor(req));
        res.json({ ok: true });
    }),
    dismiss: wrap(async (req, res) => {
        await service.dismiss(String(req.params.id), req.body, actor(req));
        res.json({ ok: true });
    })
};
