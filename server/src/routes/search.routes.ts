import { Router } from "express";
import { search } from "../controllers/search.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { searchLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.post("/", requireAuthMiddleware, searchLimiter, search);

export default router;
