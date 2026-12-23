import { Router } from "express";
import {
  listNotes,
  getNote,
  generateStudyNotesForDocument,
  deleteNote,
} from "../controllers/note.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { studyGenerationLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listNotes);
router.get("/:id", requireAuthMiddleware, getNote);
router.post("/generate/:itemId", requireAuthMiddleware, studyGenerationLimiter, generateStudyNotesForDocument);
router.delete("/:id", requireAuthMiddleware, deleteNote);

export default router;
