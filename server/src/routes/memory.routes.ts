import { Router } from "express";
import {
  listMemories,
  getMemoryById,
  addMemory,
  updateMemoryController,
  deleteMemoryController,
  deleteMemoriesBulkController,
} from "../controllers/memory.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listMemories);
router.get("/:id", requireAuthMiddleware, getMemoryById);
router.post("/", requireAuthMiddleware, addMemory);
router.patch("/:id", requireAuthMiddleware, updateMemoryController);
router.delete("/:id", requireAuthMiddleware, deleteMemoryController);
router.delete("/", requireAuthMiddleware, deleteMemoriesBulkController);

export default router;
