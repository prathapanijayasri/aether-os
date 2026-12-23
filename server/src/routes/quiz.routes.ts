import { Router } from "express";
import {
  listQuizzes,
  getQuizzesByItem,
  generateQuizForDocument,
  submitQuizAttempt,
  deleteQuiz,
} from "../controllers/quiz.controller.js";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { studyGenerationLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.get("/", requireAuthMiddleware, listQuizzes);
router.get("/item/:itemId", requireAuthMiddleware, getQuizzesByItem);
router.post("/generate/:itemId", requireAuthMiddleware, studyGenerationLimiter, generateQuizForDocument);
router.post("/:id/submit", requireAuthMiddleware, submitQuizAttempt);
router.delete("/:id", requireAuthMiddleware, deleteQuiz);

export default router;
