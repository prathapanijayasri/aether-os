import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import FlashcardSet from "../models/flashcard.model.js";
import { generateFlashcards } from "../services/ai/aiStudyService.js";
import { getRouteParam, isValidObjectId } from "../utils/validation.js";

// GET /api/flashcards
export const listFlashcardSets = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const sets = await FlashcardSet.find({ userId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: sets });
  } catch (err: any) {
    console.error("listFlashcardSets error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch flashcard sets" });
  }
};

// GET /api/flashcards/item/:itemId
export const getFlashcardsByItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const itemId = getRouteParam(req.params.itemId);
  if (!isValidObjectId(itemId)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const sets = await FlashcardSet.find({ userId, itemId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: sets });
  } catch (err: any) {
    console.error("getFlashcardsByItem error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch item flashcards" });
  }
};

// POST /api/flashcards/generate/:itemId
export const generateFlashcardsForDocument = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const itemId = getRouteParam(req.params.itemId);
  if (!isValidObjectId(itemId)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const flashcardSet = await generateFlashcards(itemId, userId);
    return res.status(201).json({ success: true, data: flashcardSet });
  } catch (err: any) {
    const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
    console.error("generateFlashcards error:", err?.name || "UnknownError", `status=${status}`);
    if (status === 429) {
      return res.status(429).json({
        success: false,
        error: "AI rate limit reached. Please wait a few seconds and try generating flashcards again.",
      });
    }
    if (status === 504 || err?.name === "LLMTimeoutError") {
      return res.status(504).json({
        success: false,
        error: "Flashcard generation timed out. Please try again.",
      });
    }
    if (status === 400 || status === 404) {
      return res.status(status).json({
        success: false,
        error: err?.message || "Document unavailable for flashcard generation.",
      });
    }
    return res.status(503).json({
      success: false,
      error: "AI service is temporarily unavailable for flashcard generation. Please try again.",
    });
  }
};

// DELETE /api/flashcards/:id
export const deleteFlashcardSet = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const setId = getRouteParam(req.params.id);
  if (!isValidObjectId(setId)) {
    return res.status(400).json({ success: false, error: "Invalid flashcard set ID" });
  }

  try {
    const set = await FlashcardSet.findById(setId);
    if (!set) return res.status(404).json({ success: false, error: "Flashcard set not found" });
    if (set.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    await set.deleteOne();
    return res.status(200).json({ success: true, message: "Flashcard set deleted" });
  } catch (err: any) {
    console.error("deleteFlashcardSet error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to delete flashcards" });
  }
};
