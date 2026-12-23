import { Router } from "express";
import { listActivities } from "../controllers/activity.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listActivities);

export default router;
