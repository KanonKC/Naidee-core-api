import { Router } from "express";
import { EventsController } from "@/controllers/events.controller";
import { VenuesController } from "@/controllers/venues.controller";
import { authenticateAdmin } from "@/middleware/authenticate-admin";

const router = Router();
const eventsController = new EventsController();
const venuesController = new VenuesController();

router.get("/events", (req, res, next) => eventsController.list(req, res, next));
router.get("/events/:id", (req, res, next) => eventsController.getById(req, res, next));

router.patch("/admin/venues", authenticateAdmin, (req, res, next) => venuesController.bulkUpdate(req, res, next));

export default router;
