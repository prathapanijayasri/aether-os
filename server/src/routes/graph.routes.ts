import { Router } from "express";
import {
  getGraphData,
  listEntities,
  getEntityNeighbors,
  searchGraph,
} from "../controllers/graph.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

// Backward-compatible visualization data
router.get("/", requireAuthMiddleware, getGraphData);

// Knowledge Graph entities and traversal
router.get("/entities", requireAuthMiddleware, listEntities);
router.get("/entities/:id/neighbors", requireAuthMiddleware, getEntityNeighbors);
router.get("/search", requireAuthMiddleware, searchGraph);

export default router;
