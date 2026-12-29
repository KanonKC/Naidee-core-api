import { Router } from "express";
import { EventsController } from "@/controllers/events.controller";
import { VenuesController } from "@/controllers/venues.controller";
import { IgSourcesController } from "@/controllers/ig-sources.controller";
import { getMapConfig } from "@/controllers/map-config.controller";
import { authenticateAdmin } from "@/middleware/authenticate-admin";
import { AdminController } from "@/controllers/admin.controller";
import { travelMatrix } from "@/controllers/travel.controller";
import { DayTripsController } from "@/controllers/day-trips.controller";
import { FoodPlacesController } from "@/controllers/food-places.controller";
import { EventReportsController } from "@/controllers/event-reports.controller";
import { rateLimit } from "@/middleware/rate-limit";
import { requireDayTrip } from "@/middleware/day-trip-enabled";

const router = Router();
const eventsController = new EventsController();
const venuesController = new VenuesController();
const igSourcesController = new IgSourcesController();

router.get("/events", (req, res, next) => eventsController.list(req, res, next));
router.get("/events/:id", (req, res, next) => eventsController.getById(req, res, next));
// Many people can share one mobile network address, so this only stops floods.
router.post("/events/:id/reports", rateLimit({ windowMs: 10 * 60_000, max: 30 }), EventReportsController.create);
router.get("/map-config", getMapConfig);
router.get("/food-places", FoodPlacesController.list);
router.get("/food-places/:id", FoodPlacesController.getById);

// Day Trip: public, no login. Planning calls OSRM, so it is limited per caller.
const planLimit = rateLimit({ windowMs: 60_000, max: 30 });
const saveLimit = rateLimit({ windowMs: 60 * 60_000, max: 60 });
router.use("/day-trips", requireDayTrip);
router.post("/day-trips/plan", planLimit, DayTripsController.plan);
router.post("/day-trips/alternatives", planLimit, DayTripsController.alternatives);
router.get("/day-trips/substitutes/:eventId", planLimit, DayTripsController.substitutes);
router.post("/day-trips", saveLimit, DayTripsController.save);
router.get("/day-trips/:token", DayTripsController.get);
router.put("/day-trips/:token", saveLimit, DayTripsController.update);
router.delete("/day-trips/:token", saveLimit, DayTripsController.remove);

router.get("/admin/event-reports", authenticateAdmin, EventReportsController.list);
router.get("/admin/event-reports/summary", authenticateAdmin, EventReportsController.summary);
router.patch("/admin/events/:id", authenticateAdmin, EventReportsController.updateEvent);
router.post("/admin/events/:id/reports/dismiss", authenticateAdmin, EventReportsController.dismiss);

router.get("/admin/venues", authenticateAdmin, (req, res, next) => venuesController.list(req, res, next));
router.patch("/admin/venues", authenticateAdmin, (req, res, next) => venuesController.bulkUpdate(req, res, next));
router.post("/admin/venues/merge", authenticateAdmin, (req, res, next) => venuesController.merge(req, res, next));
router.delete("/admin/venues/:id/aliases/:aliasId", authenticateAdmin, (req, res, next) => venuesController.removeAlias(req, res, next));

router.get("/admin/ig-sources", authenticateAdmin, (req, res, next) => igSourcesController.list(req, res, next));
router.post("/admin/ig-sources", authenticateAdmin, (req, res, next) => igSourcesController.create(req, res, next));
router.patch("/admin/ig-sources/:id", authenticateAdmin, (req, res, next) => igSourcesController.update(req, res, next));
router.post("/admin/ig-sources/:id/refresh-profile", authenticateAdmin, (req, res, next) => igSourcesController.refreshProfile(req, res, next));

router.get("/admin/food-places", authenticateAdmin, FoodPlacesController.adminList);
router.post("/admin/food-places/merge", authenticateAdmin, FoodPlacesController.adminMerge);
router.get("/admin/food-places/:id", authenticateAdmin, FoodPlacesController.adminGet);
router.patch("/admin/food-places/:id", authenticateAdmin, FoodPlacesController.adminUpdate);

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
router.post("/admin/ig-token/exchange", authenticateAdmin, AdminController.exchangeIgToken);
router.post("/admin/travel/matrix", authenticateAdmin, travelMatrix);

export default router;
