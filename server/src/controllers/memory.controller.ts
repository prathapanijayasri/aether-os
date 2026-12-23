import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Memory from "../models/memory.model.js";
import {
  saveExplicitMemory,
  updateMemory,
  deleteMemoryById,
  deleteMemoriesByScope,
  deleteMemoriesByType,
  deleteAllUserMemories,
} from "../services/ai/memoryService.js";
import {
  escapeRegex,
  getRouteParam,
  isValidObjectId,
  MAX_MEMORY_CONTENT_LENGTH,
  MAX_MEMORY_QUERY_LENGTH,
  MAX_SCOPE_ID_LENGTH,
} from "../utils/validation.js";

const VALID_MEMORY_STATUSES = new Set(["ACTIVE", "PENDING_CONFIRMATION", "SUPERSEDED", "DELETED"]);
const VALID_MEMORY_SCOPES = new Set(["USER", "CONVERSATION", "PROJECT", "TENANT"]);
const VALID_MEMORY_TYPES = new Set([
  "FACT",
  "PREFERENCE",
  "GOAL",
  "DECISION",
  "PROJECT_CONTEXT",
  "USER_PROFILE",
  "EPISODIC_EVENT",
  // Legacy aliases
  "preference",
  "goal",
  "project_context",
  "personal_context",
  "learning_context",
  "instruction",
]);

function isValidMemoryType(value: string): boolean {
  return VALID_MEMORY_TYPES.has(value) || VALID_MEMORY_TYPES.has(value.toUpperCase()) || VALID_MEMORY_TYPES.has(value.toLowerCase());
}

// GET /api/memory
export const listMemories = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const { status, type, memoryType, scope, scopeId, query } = req.query;

    const filter: Record<string, any> = { userId, tenantId: userId };

    // Reject malformed operator objects or arrays on all query parameters
    if (status !== undefined) {
      if (typeof status !== "string" || !VALID_MEMORY_STATUSES.has(status.trim().toUpperCase())) {
        return res.status(400).json({ success: false, error: "Invalid status filter" });
      }
      filter.status = status.trim().toUpperCase();
    } else {
      // By default, exclude deleted memories unless requested
      filter.status = { $nin: ["DELETED", "deleted"] };
    }

    if (memoryType !== undefined && typeof memoryType !== "string") {
      return res.status(400).json({ success: false, error: "Invalid memoryType filter" });
    }
    if (type !== undefined && typeof type !== "string") {
      return res.status(400).json({ success: false, error: "Invalid type filter" });
    }
    const requestedType = (memoryType || type) as string | undefined;
    if (requestedType !== undefined && requestedType.trim() !== "") {
      const cleanType = requestedType.trim();
      if (!isValidMemoryType(cleanType)) {
        return res.status(400).json({ success: false, error: "Invalid memory type filter" });
      }
      filter.type = cleanType;
    }

    if (scope !== undefined) {
      if (typeof scope !== "string" || !VALID_MEMORY_SCOPES.has(scope.trim().toUpperCase())) {
        return res.status(400).json({ success: false, error: "Invalid scope filter" });
      }
      filter.scope = scope.trim().toUpperCase();
    }

    if (scopeId !== undefined) {
      if (typeof scopeId !== "string" || scopeId.trim().length > MAX_SCOPE_ID_LENGTH) {
        return res.status(400).json({ success: false, error: "Invalid scopeId filter" });
      }
      if (scopeId.trim()) {
        filter.scopeId = scopeId.trim();
      }
    }

    if (query !== undefined) {
      if (typeof query !== "string") {
        return res.status(400).json({ success: false, error: "query must be a string" });
      }
      const trimmedQuery = query.trim();
      if (trimmedQuery.length > MAX_MEMORY_QUERY_LENGTH) {
        return res.status(400).json({
          success: false,
          error: `query must be at most ${MAX_MEMORY_QUERY_LENGTH} characters`,
        });
      }
      if (trimmedQuery) {
        filter.content = { $regex: escapeRegex(trimmedQuery), $options: "i" };
      }
    }

    const memories = await Memory.find(filter).sort({ updatedAt: -1 }).limit(100);
    return res.status(200).json({ success: true, data: memories });
  } catch (err: any) {
    console.error("listMemories error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch long-term memory" });
  }
};

// GET /api/memory/:id
export const getMemoryById = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid memory ID" });
  }

  try {
    const memory = await Memory.findOne({ _id: id, userId, tenantId: userId });
    if (!memory) {
      return res.status(404).json({ success: false, error: "Memory not found" });
    }
    return res.status(200).json({ success: true, data: memory });
  } catch (err: any) {
    console.error("getMemoryById error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch memory" });
  }
};

// POST /api/memory
export const addMemory = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const {
      content,
      type,
      memoryType,
      category,
      key,
      value,
      confidence,
      source,
      scope,
      scopeId,
      importance,
    } = body;

    if (content !== undefined && typeof content !== "string") {
      return res.status(400).json({ success: false, error: "Memory content must be a string" });
    }

    let memoryContent = typeof content === "string" ? content.trim() : "";
    let finalType = memoryType ?? type;

    if (!memoryContent && typeof key === "string" && typeof value === "string" && key.trim() && value.trim()) {
      memoryContent = `${key.trim()}: ${value.trim()}`;
    }
    if (!finalType && typeof category === "string") {
      if (category === "learning_goal") finalType = "GOAL";
      else if (category === "preference") finalType = "PREFERENCE";
      else finalType = "PROJECT_CONTEXT";
    }

    if (!memoryContent) {
      return res.status(400).json({ success: false, error: "Memory content is required" });
    }
    if (memoryContent.length > MAX_MEMORY_CONTENT_LENGTH) {
      return res.status(400).json({
        success: false,
        error: `Memory content must be at most ${MAX_MEMORY_CONTENT_LENGTH} characters`,
      });
    }

    if (finalType !== undefined && (typeof finalType !== "string" || !isValidMemoryType(finalType.trim()))) {
      return res.status(400).json({ success: false, error: "Invalid memory type" });
    }

    if (scope !== undefined && (typeof scope !== "string" || !VALID_MEMORY_SCOPES.has(scope.trim().toUpperCase()))) {
      return res.status(400).json({ success: false, error: "Invalid memory scope" });
    }

    if (scopeId !== undefined && (typeof scopeId !== "string" || scopeId.trim().length > MAX_SCOPE_ID_LENGTH)) {
      return res.status(400).json({ success: false, error: "Invalid scopeId" });
    }

    if (confidence !== undefined && (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
      return res.status(400).json({ success: false, error: "confidence must be a number between 0 and 1" });
    }

    if (importance !== undefined && (typeof importance !== "number" || !Number.isFinite(importance) || importance < 0 || importance > 1)) {
      return res.status(400).json({ success: false, error: "importance must be a number between 0 and 1" });
    }

    const saved = await saveExplicitMemory(userId, {
      content: memoryContent,
      type: (typeof finalType === "string" ? finalType.trim() : "PREFERENCE") as any,
      confidence: typeof confidence === "number" ? confidence : 1.0,
      source: source === "inferred" ? "inferred" : "explicit_user",
      scope: (typeof scope === "string" ? scope.trim().toUpperCase() : "USER") as any,
      scopeId: typeof scopeId === "string" && scopeId.trim() ? scopeId.trim() : undefined,
      importance: typeof importance === "number" ? importance : 0.8,
      tenantId: userId,
    });

    return res.status(201).json({ success: true, data: saved });
  } catch (err: any) {
    console.error("addMemory error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to save memory item" });
  }
};

// PATCH /api/memory/:id
export const updateMemoryController = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid memory ID" });
  }

  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const { content, type, memoryType, status } = body;

    if (content !== undefined) {
      if (typeof content !== "string" || !content.trim() || content.trim().length > MAX_MEMORY_CONTENT_LENGTH) {
        return res.status(400).json({
          success: false,
          error: `Memory content must be a non-empty string up to ${MAX_MEMORY_CONTENT_LENGTH} characters`,
        });
      }
    }

    const requestedType = memoryType ?? type;
    if (requestedType !== undefined && (typeof requestedType !== "string" || !isValidMemoryType(requestedType.trim()))) {
      return res.status(400).json({ success: false, error: "Invalid memory type" });
    }

    if (status !== undefined && (typeof status !== "string" || !VALID_MEMORY_STATUSES.has(status.trim().toUpperCase()))) {
      return res.status(400).json({ success: false, error: "Invalid memory status" });
    }

    const updated = await updateMemory(
      userId,
      id,
      {
        content: typeof content === "string" ? content.trim() : undefined,
        type: typeof requestedType === "string" ? (requestedType.trim() as any) : undefined,
        status: typeof status === "string" ? (status.trim().toUpperCase() as any) : undefined,
      },
      userId
    );

    if (!updated) {
      return res.status(404).json({ success: false, error: "Memory not found or access denied" });
    }

    return res.status(200).json({ success: true, data: updated });
  } catch (err: any) {
    console.error("updateMemory error:", err);
    return res.status(500).json({ success: false, error: "Failed to update memory item" });
  }
};

// DELETE /api/memory/:id
export const deleteMemoryController = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid memory ID" });
  }

  try {
    const result = await deleteMemoryById(userId, id, userId);

    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, error: "Memory not found or access denied" });
    }

    return res.status(200).json({ success: true, message: "Memory deleted successfully" });
  } catch (err: any) {
    console.error("deleteMemory error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete memory item" });
  }
};

// DELETE /api/memory (bulk deletion by scope, type, or all)
export const deleteMemoriesBulkController = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const { scope, scopeId, type, memoryType, all } = body;

    if (all === true) {
      const result = await deleteAllUserMemories(userId, userId);
      return res.status(200).json({ success: true, deletedCount: result.deletedCount });
    }

    if (scope !== undefined) {
      if (typeof scope !== "string" || !VALID_MEMORY_SCOPES.has(scope.trim().toUpperCase())) {
        return res.status(400).json({ success: false, error: "Invalid memory scope" });
      }
      if (scopeId !== undefined && (typeof scopeId !== "string" || scopeId.trim().length > MAX_SCOPE_ID_LENGTH)) {
        return res.status(400).json({ success: false, error: "Invalid scopeId" });
      }
      const result = await deleteMemoriesByScope(
        userId,
        scope.trim().toUpperCase() as any,
        typeof scopeId === "string" && scopeId.trim() ? scopeId.trim() : undefined,
        userId
      );
      return res.status(200).json({ success: true, deletedCount: result.deletedCount });
    }

    const targetType = memoryType ?? type;
    if (targetType !== undefined) {
      if (typeof targetType !== "string" || !isValidMemoryType(targetType.trim())) {
        return res.status(400).json({ success: false, error: "Invalid memory type" });
      }
      const result = await deleteMemoriesByType(userId, targetType.trim() as any, userId);
      return res.status(200).json({ success: true, deletedCount: result.deletedCount });
    }

    return res.status(400).json({
      success: false,
      error: "Specify 'scope', 'type', or 'all: true' for bulk deletion",
    });
  } catch (err: any) {
    console.error("deleteMemoriesBulk error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete memories" });
  }
};
