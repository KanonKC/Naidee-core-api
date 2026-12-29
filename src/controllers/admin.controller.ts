import { Request, Response, NextFunction } from "express";
import { AdminPipelineService } from "@/services/admin-pipeline.service";
import { AdminConfigService } from "@/services/admin-config.service";
import { IgTokenService } from "@/services/ig-token.service";

const pipeline = new AdminPipelineService();
const configs = new AdminConfigService();
const igToken = new IgTokenService(configs);

/**
 * Who pressed the button, as the website's server forwarded it. Trusted only
 * because the request already passed authenticateAdmin.
 */
function actor(req: Request): string | undefined {
    const value = req.header("x-admin-actor");
    return value ? value.slice(0, 320) : undefined;
}

type Handler = (req: Request, res: Response) => Promise<void>;

function wrap(handler: Handler) {
    return (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);
}

export const AdminController = {
    trigger: wrap(async (req, res) => {
        const result = await pipeline.trigger(String(req.params.step), req.body, actor(req));
        res.status(result.httpStatus).json(result.body);
    }),
    summary: wrap(async (_req, res) => {
        res.json(await pipeline.summary());
    }),
    listRuns: wrap(async (req, res) => {
        res.json(await pipeline.listRuns(req.query));
    }),
    getRun: wrap(async (req, res) => {
        res.json(await pipeline.getRun(String(req.params.step), String(req.params.id)));
    }),
    listCalls: wrap(async (req, res) => {
        res.json(await pipeline.listCalls(String(req.params.step), String(req.params.id), req.query));
    }),
    getPost: wrap(async (req, res) => {
        res.json(await pipeline.getPost(String(req.params.id)));
    }),
    getPrompt: wrap(async (req, res) => {
        res.json(await pipeline.getPrompt(String(req.params.hash)));
    }),

    listConfigs: wrap(async (_req, res) => {
        res.json(await configs.list());
    }),
    setConfig: wrap(async (req, res) => {
        res.json(await configs.set(String(req.params.key), req.body, actor(req)));
    }),
    resetConfig: wrap(async (req, res) => {
        res.json(await configs.reset(String(req.params.key), actor(req)));
    }),
    testConfig: wrap(async (req, res) => {
        res.json(await configs.test(String(req.params.key), req.body));
    }),
    revealConfig: wrap(async (req, res) => {
        res.set("Cache-Control", "no-store");
        res.json(await configs.reveal(String(req.params.key), req.body, actor(req)));
    }),
    exchangeIgToken: wrap(async (req, res) => {
        res.set("Cache-Control", "no-store");
        res.json(await igToken.exchange(req.body, actor(req)));
    }),
    configAudit: wrap(async (_req, res) => {
        res.json({ data: await configs.audit() });
    })
};
