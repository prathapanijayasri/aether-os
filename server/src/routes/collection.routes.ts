import { Router } from "express";
import { listCollections, createCollection, deleteCollection } from "../controllers/collection.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listCollections);
router.post("/", requireAuthMiddleware, createCollection);
router.delete("/:id", requireAuthMiddleware, deleteCollection);

export default router;
