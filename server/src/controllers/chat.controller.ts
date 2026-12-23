import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { answerUserQuestion, streamUserQuestion } from "../services/ai/chatService.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import AgentRun from "../models/agentRun.model.js";
import {
  getOrCreateConversation,
  loadRecentConversationHistory,
  saveUserMessage,
  saveAssistantMessage,
} from "../services/conversationService.js";
import { extractMemoriesFromTurn } from "../services/ai/memoryService.js";
import { AIError, classifyError, sanitizeAIError } from "../utils/aiError.js";
import { logAIEvent } from "../utils/aiLogger.js";
import { getRouteParam, isValidObjectId, MAX_CHAT_QUESTION_LENGTH } from "../utils/validation.js";

function getAuthUser(req: Request): string | undefined {
  try {
    const auth = getAuth(req);
    return auth?.userId || (req as any).auth?.userId;
  } catch (_e) {
    return (req as any).auth?.userId;
  }
}

/**
 * Creates a new conversation.
 * POST /api/chat/conversations
 */
export const createConversation = async (req: Request, res: Response) => {
  try {
    const userId = getAuthUser(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { title } = req.body ?? {};
    if (title !== undefined && typeof title !== "string") {
      return res.status(400).json({ success: false, error: "Valid title string is required" });
    }
    const conversation = await Conversation.create({
      userId,
      title: typeof title === "string" && title.trim() ? title.trim().substring(0, 40) : "New Conversation",
      lastMessageAt: new Date(),
    });

    return res.status(201).json({
      success: true,
      conversation,
    });
  } catch (error: any) {
    console.error("createConversation error:", error?.name || "UnknownError");
    return res.status(500).json({
      success: false,
      error: "Failed to create conversation",
    });
  }
};

/**
 * Gets all conversations for the authenticated user (newest first).
 * GET /api/chat/conversations
 */
export const getConversations = async (req: Request, res: Response) => {
  try {
    const userId = getAuthUser(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const conversations = await Conversation.find({ userId })
      .sort({ lastMessageAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      conversations,
    });
  } catch (error: any) {
    console.error("getConversations error:", error?.name || "UnknownError");
    return res.status(500).json({
      success: false,
      error: "Failed to fetch conversations",
    });
  }
};

/**
 * Gets all messages for a specific conversation ID.
 * GET /api/chat/conversations/:id
 */
export const getMessages = async (req: Request, res: Response) => {
  try {
    const userId = getAuthUser(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const id = getRouteParam(req.params.id);
    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, error: "Invalid conversation ID" });
    }
    const conversation = await Conversation.findOne({ _id: id, userId });
    if (!conversation) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }

    const messages = await Message.find({ conversationId: id })
      .sort({ createdAt: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      conversation,
      messages,
    });
  } catch (error: any) {
    console.error("getMessages error:", error?.name || "UnknownError");
    return res.status(500).json({
      success: false,
      error: "Failed to fetch conversation messages",
    });
  }
};

/**
 * Renames a conversation.
 * PATCH /api/chat/conversations/:id
 */
export const renameConversation = async (req: Request, res: Response) => {
  try {
    const userId = getAuthUser(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const id = getRouteParam(req.params.id);
    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, error: "Invalid conversation ID" });
    }
    const { title } = req.body ?? {};

    if (!title || typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ success: false, error: "Valid title string is required" });
    }

    const conversation = await Conversation.findOneAndUpdate(
      { _id: id, userId },
      { title: title.trim().substring(0, 40) },
      { new: true }
    );

    if (!conversation) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }

    return res.status(200).json({
      success: true,
      conversation,
    });
  } catch (error: any) {
    console.error("renameConversation error:", error?.name || "UnknownError");
    return res.status(500).json({
      success: false,
      error: "Failed to rename conversation",
    });
  }
};

/**
 * Deletes a conversation and its messages.
 * DELETE /api/chat/conversations/:id
 */
export const deleteConversation = async (req: Request, res: Response) => {
  try {
    const userId = getAuthUser(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const id = getRouteParam(req.params.id);
    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, error: "Invalid conversation ID" });
    }
    const conversation = await Conversation.findOneAndDelete({ _id: id, userId });
    if (!conversation) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }

    // Tenant-safe cascade deletion of conversation messages and agent execution runs
    await Promise.all([
      Message.deleteMany({ conversationId: id }),
      AgentRun.deleteMany({ conversationId: id, userId }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Conversation deleted successfully",
    });
  } catch (error: any) {
    console.error("deleteConversation error:", error?.name || "UnknownError");
    return res.status(500).json({
      success: false,
      error: "Failed to delete conversation",
    });
  }
};

/**
 * Handles RAG chat requests over the user's knowledge base, persisting messages.
 * POST /api/chat
 */
export const chat = async (req: Request, res: Response) => {
  const correlationId =
    (req.headers?.["x-correlation-id"] as string) ||
    `chat_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  try {
    const userId = getAuthUser(req);
    if (!userId) {
      const err = new AIError("AUTH_ERROR", "Unauthorized", { statusCode: 401 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    const { question, itemId, conversationId } = req.body ?? {};
    if (!question || typeof question !== "string" || !question.trim()) {
      const err = new AIError("VALIDATION_ERROR", "question string is required", { statusCode: 400 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }
    if (question.trim().length > MAX_CHAT_QUESTION_LENGTH) {
      const err = new AIError("VALIDATION_ERROR", `question must be at most ${MAX_CHAT_QUESTION_LENGTH} characters`, { statusCode: 400 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }
    if (itemId !== undefined && itemId !== null && itemId !== "" && !isValidObjectId(itemId)) {
      const err = new AIError("VALIDATION_ERROR", "Invalid itemId", { statusCode: 400 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }
    if (conversationId !== undefined && conversationId !== null && conversationId !== "" && !isValidObjectId(conversationId)) {
      const err = new AIError("VALIDATION_ERROR", "Invalid conversationId", { statusCode: 400 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    logAIEvent("AI_REQUEST_START", { correlationId, userId, task: "rag_answer" });

    // 1. Resolve conversation (or create if new)
    const targetConversation = await getOrCreateConversation(userId, conversationId, question.trim());
    if (!targetConversation) {
      const err = new AIError("DATABASE_ERROR", "Conversation not found or unauthorized", { statusCode: 404 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    // 2. Load recent bounded conversation history (chronological)
    const previousMessages = conversationId
      ? await loadRecentConversationHistory(targetConversation._id, 6)
      : [];

    // 3. Save user message to database
    let userMsg: any;
    try {
      userMsg = await saveUserMessage(targetConversation._id, question.trim());
    } catch (saveErr: any) {
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist user message", {
        statusCode: 500,
        cause: saveErr,
      });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    // 4. Generate grounded RAG answer using existing service with history
    const result = await answerUserQuestion(
      question.trim(),
      userId,
      typeof itemId === "string" ? itemId : undefined,
      previousMessages
    );

    // 5. Save assistant message to database with sources and telemetry
    try {
      await saveAssistantMessage(targetConversation._id, result.answer, {
        sources: result.sources,
        telemetry: result.telemetry,
      });

      // Phase 12.2: Asynchronous durable memory extraction hook (non-blocking, full provenance)
      extractMemoriesFromTurn(userId, question.trim(), result.answer, previousMessages, {
        conversationId: targetConversation._id.toString(),
        messageId: userMsg?._id?.toString(),
        tenantId: userId,
      }).catch((memErr) => {
        console.warn("[ChatController] Background memory extraction skipped or failed:", memErr?.message);
      });
    } catch (saveErr: any) {
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist assistant message", {
        statusCode: 500,
        cause: saveErr,
      });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    logAIEvent("AI_REQUEST_COMPLETE", {
      correlationId,
      userId,
      latencyMs: result.telemetry?.latencyMs,
      tokens: result.telemetry?.usage?.totalTokens,
    });

    return res.status(200).json({
      success: true,
      conversationId: targetConversation._id,
      title: targetConversation.title,
      answer: result.answer,
      sources: result.sources,
      telemetry: result.telemetry,
      correlationId,
    });
  } catch (error: any) {
    const aiErr = classifyError(error);
    const safe = sanitizeAIError(aiErr, correlationId);
    logAIEvent("AI_REQUEST_FAILED", {
      correlationId,
      errorCode: safe.payload.errorCode,
      message: safe.payload.message,
    });
    return res.status(safe.statusCode).json(safe.payload);
  }
};

/**
 * Handles real-time Server-Sent Events (SSE) streaming for Direct RAG answers.
 * POST /api/chat/stream
 */
export const chatStream = async (req: Request, res: Response) => {
  const correlationId =
    (req.headers?.["x-correlation-id"] as string) ||
    `chat_stream_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const userId = getAuthUser(req);
  if (!userId) {
    const err = new AIError("AUTH_ERROR", "Unauthorized", { statusCode: 401 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  const { question, itemId, conversationId } = req.body ?? {};
  if (!question || typeof question !== "string" || !question.trim()) {
    const err = new AIError("VALIDATION_ERROR", "question string is required", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (question.trim().length > MAX_CHAT_QUESTION_LENGTH) {
    const err = new AIError("VALIDATION_ERROR", `question must be at most ${MAX_CHAT_QUESTION_LENGTH} characters`, { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (itemId !== undefined && itemId !== null && itemId !== "" && !isValidObjectId(itemId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid itemId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (conversationId !== undefined && conversationId !== null && conversationId !== "" && !isValidObjectId(conversationId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid conversationId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  // Set SSE Headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  // State Machine: idle -> connecting -> streaming -> completed / cancelled / failed
  let state: "idle" | "connecting" | "streaming" | "completed" | "cancelled" | "failed" = "idle";
  const abortController = new AbortController();

  req.on("close", () => {
    if (state !== "completed") {
      state = "cancelled";
      abortController.abort();
      logAIEvent("AI_REQUEST_CANCELLED", {
        correlationId,
        userId,
        message: "Client closed connection mid-stream",
      });
    }
  });

  const sendEvent = (event: string, data: any) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  const cleanQ = question.trim();

  try {
    state = "connecting";
    logAIEvent("AI_REQUEST_START", { correlationId, userId, task: "rag_answer_stream" });
    sendEvent("connection", { status: "connected", correlationId, connectionId: `sse_rag_${Date.now()}` });

    // 1. Resolve conversation (or create if new)
    const targetConversation = await getOrCreateConversation(userId, conversationId, cleanQ);
    if (!targetConversation) {
      state = "failed";
      const err = new AIError("DATABASE_ERROR", "Conversation not found or unauthorized", { statusCode: 404 });
      sendEvent("error", sanitizeAIError(err, correlationId).payload);
      res.end();
      return;
    }

    sendEvent("message_start", {
      conversationId: targetConversation._id,
      title: targetConversation.title,
    });

    // 2. Load recent bounded conversation history
    const previousMessages = conversationId
      ? await loadRecentConversationHistory(targetConversation._id, 6)
      : [];

    // 3. Save user message to database
    let userMsg: any;
    try {
      userMsg = await saveUserMessage(targetConversation._id, cleanQ);
    } catch (saveErr: any) {
      state = "failed";
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist user message", {
        statusCode: 500,
        cause: saveErr,
      });
      sendEvent("error", sanitizeAIError(err, correlationId).payload);
      res.end();
      return;
    }

    // 4. Stream response progressively
    const result = await streamUserQuestion(
      cleanQ,
      userId,
      typeof itemId === "string" ? itemId : undefined,
      previousMessages,
      (token) => {
        if (state === "connecting") {
          state = "streaming";
        }
        sendEvent("token", { delta: token, token });
      },
      abortController.signal
    );

    // Emit sources event
    sendEvent("sources", { sources: result.sources });

    // 5. Save final assembled assistant message with sources to database
    try {
      await saveAssistantMessage(targetConversation._id, result.answer, {
        sources: result.sources,
        telemetry: result.telemetry,
      });

      // Phase 12.2: Asynchronous durable memory extraction hook (non-blocking, full provenance)
      extractMemoriesFromTurn(userId, cleanQ, result.answer, previousMessages, {
        conversationId: targetConversation._id.toString(),
        messageId: userMsg?._id?.toString(),
        tenantId: userId,
      }).catch((memErr) => {
        console.warn("[ChatController:Stream] Background memory extraction skipped or failed:", memErr?.message);
      });
    } catch (persistErr: any) {
      state = "failed";
      const persistAIError = new AIError(
        "PERSISTENCE_ERROR",
        "Failed to persist chat message to database",
        { statusCode: 500, cause: persistErr }
      );
      logAIEvent("AI_REQUEST_FAILED", {
        correlationId,
        userId,
        errorCode: persistAIError.code,
        message: persistAIError.message,
      });
      sendEvent("error", sanitizeAIError(persistAIError, correlationId).payload);
      res.end();
      return;
    }

    // Mark as completed
    state = "completed";
    logAIEvent("AI_REQUEST_COMPLETE", {
      correlationId,
      userId,
      latencyMs: result.telemetry?.latencyMs,
      tokens: result.telemetry?.usage?.totalTokens,
    });

    // Emit done event
    sendEvent("done", {
      conversationId: targetConversation._id,
      answer: result.answer,
      sources: result.sources,
      telemetry: result.telemetry,
      correlationId,
    });

    res.end();
  } catch (error: any) {
    if (abortController.signal.aborted || (error as any)?.code === "CLIENT_ABORTED") {
      state = "cancelled";
      logAIEvent("AI_REQUEST_CANCELLED", { correlationId, userId, message: "Direct RAG stream aborted" });
      if (!res.writableEnded) {
        const safe = sanitizeAIError(new AIError("CLIENT_ABORTED", "Request cancelled by client", { statusCode: 499 }), correlationId);
        sendEvent("error", safe.payload);
      }
    } else {
      state = "failed";
      const aiErr = classifyError(error);
      const safe = sanitizeAIError(aiErr, correlationId);
      logAIEvent("AI_REQUEST_FAILED", {
        correlationId,
        userId,
        errorCode: safe.payload.errorCode,
        message: safe.payload.message,
      });
      sendEvent("error", safe.payload);
    }
    if (!res.writableEnded) {
      res.end();
    }
  }
};
