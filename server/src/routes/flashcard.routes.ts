import { Router } from "express";
import {
  listFlashcardSets,
  getFlashcardsByItem,
  generateFlashcardsForDocument,
  deleteFlashcardSet,
} from "../controllers/flashcard.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { studyGenerationLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listFlashcardSets);
router.get("/item/:itemId", requireAuthMiddleware, getFlashcardsByItem);
router.post("/generate/:itemId", requireAuthMiddleware, studyGenerationLimiter, generateFlashcardsForDocument);
router.delete("/:id", requireAuthMiddleware, deleteFlashcardSet);

export default router;
