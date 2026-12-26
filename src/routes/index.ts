import { Router } from "express";
import { EventsController } from "@/controllers/events.controller";
import { VenuesController } from "@/controllers/venues.controller";
import { IgSourcesController } from "@/controllers/ig-sources.controller";
import { getMapConfig } from "@/controllers/map-config.controller";
import { authenticateAdmin } from "@/middleware/authenticate-admin";
import { AdminController } from "@/controllers/admin.controller";
import { travelMatrix } from "@/controllers/travel.controller";

const router = Router();
const eventsController = new EventsController();
const venuesController = new VenuesController();
const igSourcesController = new IgSourcesController();

router.get("/events", (req, res, next) => eventsController.list(req, res, next));
router.get("/events/:id", (req, res, next) => eventsController.getById(req, res, next));
router.get("/map-config", getMapConfig);

router.get("/admin/venues", authenticateAdmin, (req, res, next) => venuesController.list(req, res, next));
router.patch("/admin/venues", authenticateAdmin, (req, res, next) => venuesController.bulkUpdate(req, res, next));
router.post("/admin/venues/merge", authenticateAdmin, (req, res, next) => venuesController.merge(req, res, next));
router.delete("/admin/venues/:id/aliases/:aliasId", authenticateAdmin, (req, res, next) => venuesController.removeAlias(req, res, next));

router.get("/admin/ig-sources", authenticateAdmin, (req, res, next) => igSourcesController.list(req, res, next));
router.post("/admin/ig-sources", authenticateAdmin, (req, res, next) => igSourcesController.create(req, res, next));
router.patch("/admin/ig-sources/:id", authenticateAdmin, (req, res, next) => igSourcesController.update(req, res, next));

// Admin dashboard. Called only by the website's server (it holds ADMIN_API_KEY
// and forwards the signed-in admin's email in x-admin-actor).
router.post("/admin/pipeline/:step/run", authenticateAdmin, AdminController.trigger);
router.get("/admin/pipeline/summary", authenticateAdmin, AdminController.summary);
router.get("/admin/runs", authenticateAdmin, AdminController.listRuns);
router.get("/admin/runs/:step/:id", authenticateAdmin, AdminController.getRun);
router.get("/admin/runs/:step/:id/llm-calls", authenticateAdmin, AdminController.listCalls);
router.get("/admin/posts/:id", authenticateAdmin, AdminController.getPost);
router.get("/admin/prompts/:hash", authenticateAdmin, AdminController.getPrompt);
router.get("/admin/configs", authenticateAdmin, AdminController.listConfigs);
router.get("/admin/configs/audit", authenticateAdmin, AdminController.configAudit);
router.put("/admin/configs/:key", authenticateAdmin, AdminController.setConfig);
router.delete("/admin/configs/:key", authenticateAdmin, AdminController.resetConfig);
router.post("/admin/configs/:key/test", authenticateAdmin, AdminController.testConfig);
router.post("/admin/configs/:key/reveal", authenticateAdmin, AdminController.revealConfig);
router.post("/admin/travel/matrix", authenticateAdmin, travelMatrix);

export default router;
