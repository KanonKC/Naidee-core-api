import { Router } from "express";
import { EventsController } from "@/controllers/events.controller";

const router = Router();
const eventsController = new EventsController();

router.get("/events", (req, res, next) => eventsController.list(req, res, next));
router.get("/events/:id", (req, res, next) => eventsController.getById(req, res, next));

export default router;
