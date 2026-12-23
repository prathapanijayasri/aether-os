import { Router } from "express";
import { getAdminStats } from "../controllers/admin.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/stats", requireAuthMiddleware, getAdminStats);

export default router;
