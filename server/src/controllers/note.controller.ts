import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Note from "../models/note.model.js";
import { generateStudyNotes } from "../services/ai/aiStudyService.js";
import { getRouteParam, isValidObjectId } from "../utils/validation.js";

// GET /api/notes
export const listNotes = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const notes = await Note.find({ userId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: notes });
  } catch (err: any) {
    console.error("listNotes error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch study notes" });
  }
};

// GET /api/notes/:id
export const getNote = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const noteId = getRouteParam(req.params.id);
  if (!isValidObjectId(noteId)) {
    return res.status(400).json({ success: false, error: "Invalid note ID" });
  }

  try {
    const note = await Note.findById(noteId);
    if (!note) return res.status(404).json({ success: false, error: "Note not found" });
    if (note.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    return res.status(200).json({ success: true, data: note });
  } catch (err: any) {
    console.error("getNote error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch note" });
  }
};

// POST /api/notes/generate/:itemId
export const generateStudyNotesForDocument = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const itemId = getRouteParam(req.params.itemId);
  if (!isValidObjectId(itemId)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const note = await generateStudyNotes(itemId, userId);
    return res.status(201).json({ success: true, data: note });
  } catch (err: any) {
    const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
    console.error("generateStudyNotes error:", err?.name || "UnknownError", `status=${status}`);
    if (status === 429) {
      return res.status(429).json({
        success: false,
        error: "AI rate limit reached. Please wait a few seconds and try generating study notes again.",
      });
    }
    if (status === 504 || err?.name === "LLMTimeoutError") {
      return res.status(504).json({
        success: false,
        error: "Study notes generation timed out. Please try again.",
      });
    }
    if (status === 400 || status === 404) {
      return res.status(status).json({
        success: false,
        error: err?.message || "Document unavailable for study notes generation.",
      });
    }
    return res.status(503).json({
      success: false,
      error: "AI service is temporarily unavailable for study notes generation. Please try again.",
    });
  }
};

// DELETE /api/notes/:id
export const deleteNote = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const noteId = getRouteParam(req.params.id);
  if (!isValidObjectId(noteId)) {
    return res.status(400).json({ success: false, error: "Invalid note ID" });
  }

  try {
    const note = await Note.findById(noteId);
    if (!note) return res.status(404).json({ success: false, error: "Note not found" });
    if (note.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    await note.deleteOne();
    return res.status(200).json({ success: true, message: "Note deleted" });
  } catch (err: any) {
    console.error("deleteNote error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to delete note" });
  }
};
