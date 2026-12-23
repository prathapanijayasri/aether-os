import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Quiz from "../models/quiz.model.js";
import { generateQuiz } from "../services/ai/aiStudyService.js";
import { logActivity } from "../services/activityLogger.js";
import { getRouteParam, isValidObjectId } from "../utils/validation.js";

// GET /api/quizzes
export const listQuizzes = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const quizzes = await Quiz.find({ userId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: quizzes });
  } catch (err: any) {
    console.error("listQuizzes error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch quizzes" });
  }
};

// GET /api/quizzes/item/:itemId
export const getQuizzesByItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const itemId = getRouteParam(req.params.itemId);
  if (!isValidObjectId(itemId)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const quizzes = await Quiz.find({ userId, itemId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: quizzes });
  } catch (err: any) {
    console.error("getQuizzesByItem error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch document quizzes" });
  }
};

// POST /api/quizzes/generate/:itemId
export const generateQuizForDocument = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const itemId = getRouteParam(req.params.itemId);
  if (!isValidObjectId(itemId)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const quiz = await generateQuiz(itemId, userId);
    return res.status(201).json({ success: true, data: quiz });
  } catch (err: any) {
    const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
    console.error("generateQuiz error:", err?.name || "UnknownError", `status=${status}`);
    if (status === 429) {
      return res.status(429).json({
        success: false,
        error: "AI rate limit reached. Please wait a few seconds and try generating a quiz again.",
      });
    }
    if (status === 504 || err?.name === "LLMTimeoutError") {
      return res.status(504).json({
        success: false,
        error: "Quiz generation timed out. Please try again.",
      });
    }
    if (status === 400 || status === 404) {
      return res.status(status).json({
        success: false,
        error: err?.message || "Document unavailable for quiz generation.",
      });
    }
    return res.status(503).json({
      success: false,
      error: "AI service is temporarily unavailable for quiz generation. Please try again.",
    });
  }
};

// POST /api/quizzes/:id/submit
export const submitQuizAttempt = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const quizId = getRouteParam(req.params.id);
  if (!isValidObjectId(quizId)) {
    return res.status(400).json({ success: false, error: "Invalid quiz ID" });
  }

  const { score, total } = req.body ?? {};
  if (
    typeof score !== "number" ||
    typeof total !== "number" ||
    !Number.isFinite(score) ||
    !Number.isFinite(total) ||
    !Number.isInteger(score) ||
    !Number.isInteger(total) ||
    total <= 0 ||
    total > 500 ||
    score < 0 ||
    score > total
  ) {
    return res.status(400).json({
      success: false,
      error: "score and total must be valid integers with total > 0 and 0 <= score <= total",
    });
  }

  try {
    const quiz = await Quiz.findById(quizId);
    if (!quiz) return res.status(404).json({ success: false, error: "Quiz not found" });
    if (quiz.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    if (Array.isArray(quiz.questions) && quiz.questions.length > 0 && total > quiz.questions.length) {
      return res.status(400).json({
        success: false,
        error: "total cannot exceed the number of questions in this quiz",
      });
    }

    quiz.attempts.push({
      score,
      total,
      date: new Date(),
    });

    await quiz.save();

    const percent = Math.round((score / total) * 100);
    await logActivity(
      userId,
      "quiz_completed",
      `Completed quiz "${quiz.title}" with score ${score}/${total} (${percent}%)`,
      quiz.itemId ? quiz.itemId.toString() : undefined,
      { score, total, percent }
    );

    return res.status(200).json({ success: true, data: quiz });
  } catch (err: any) {
    console.error("submitQuizAttempt error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to submit quiz attempt" });
  }
};

// DELETE /api/quizzes/:id
export const deleteQuiz = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const quizId = getRouteParam(req.params.id);
  if (!isValidObjectId(quizId)) {
    return res.status(400).json({ success: false, error: "Invalid quiz ID" });
  }

  try {
    const quiz = await Quiz.findById(quizId);
    if (!quiz) return res.status(404).json({ success: false, error: "Quiz not found" });
    if (quiz.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    await quiz.deleteOne();
    return res.status(200).json({ success: true, message: "Quiz deleted" });
  } catch (err: any) {
    console.error("deleteQuiz error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to delete quiz" });
  }
};
