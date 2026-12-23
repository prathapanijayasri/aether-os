import { Router } from "express";
import { getAnalyticsStats } from "../controllers/analytics.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/stats", requireAuthMiddleware, getAnalyticsStats);

export default router;
