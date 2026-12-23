import { Router } from "express";
import { runAgent, runAgentStream, getAgentRun } from "../controllers/agent.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { agentLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.post("/run", requireAuthMiddleware, agentLimiter, runAgent);
router.post("/stream", requireAuthMiddleware, agentLimiter, runAgentStream);
router.get("/runs/:id", requireAuthMiddleware, getAgentRun);

export default router;
