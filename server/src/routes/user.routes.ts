import { Router } from "express";
import { getOrSyncProfile } from "../controllers/user.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

// Protect the profile endpoint so only authenticated Clerk users can access/sync it
router.get("/profile", requireAuthMiddleware, getOrSyncProfile);

export default router;
