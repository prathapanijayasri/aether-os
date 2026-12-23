import { Request, Response } from "express";
import mongoose from "mongoose";
import { getAuth } from "@clerk/express";
import { runAgentTask } from "../services/ai/agentEngine.js";
import { logActivity } from "../services/activityLogger.js";
import {
  getOrCreateConversation,
  loadRecentConversationHistory,
  saveUserMessage,
  saveAssistantMessage,
} from "../services/conversationService.js";
import { extractMemoriesFromTurn } from "../services/ai/memoryService.js";
import AgentRun, {
  IAgentStepPersisted,
  transitionAgentRunStatus,
  recoverStaleAgentRuns,
  findActiveAgentRun,
} from "../models/agentRun.model.js";
import type { AgentProgressEvent } from "../services/agent/agentTypes.js";
import { AIError, classifyError, sanitizeAIError } from "../utils/aiError.js";
import { logAIEvent } from "../utils/aiLogger.js";
import { getRouteParam, isValidObjectId, MAX_AGENT_PROMPT_LENGTH } from "../utils/validation.js";
import { sanitizeCitationUrl } from "../utils/promptSafety.js";

const VALID_SOURCE_TYPES = new Set(["knowledge", "memory", "web", "graph"]);

function mapPersistedSources(rawSources: unknown): any[] {
  if (!Array.isArray(rawSources)) return [];
  const mapped: any[] = [];
  for (const s of rawSources) {
    if (!s || typeof s !== "object") continue;
    const src = s as Record<string, any>;
    const text = typeof src.text === "string" ? src.text : undefined;
    const title = typeof src.title === "string" ? src.title.trim() : undefined;
    if (!text && !title) continue;
    const safeType =
      typeof src.type === "string" && VALID_SOURCE_TYPES.has(src.type)
        ? src.type
        : src.itemId
          ? "knowledge"
          : undefined;
    mapped.push({
      ...(typeof src.itemId === "string" && src.itemId.trim() ? { itemId: src.itemId.trim() } : {}),
      ...(typeof src.chunkId === "string" && src.chunkId.trim() ? { chunkId: src.chunkId.trim() } : {}),
      ...(safeType ? { type: safeType } : {}),
      ...(title ? { title } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(sanitizeCitationUrl(src.url) ? { url: sanitizeCitationUrl(src.url) } : {}),
      ...(typeof src.domain === "string" && src.domain.trim() ? { domain: src.domain.trim() } : {}),
      ...(typeof src.publishedAt === "string" && src.publishedAt.trim()
        ? { publishedAt: src.publishedAt.trim() }
        : {}),
      ...(typeof src.retrievedAt === "string" && src.retrievedAt.trim()
        ? { retrievedAt: src.retrievedAt.trim() }
        : {}),
      ...(typeof src.score === "number" && Number.isFinite(src.score) ? { score: src.score } : {}),
    });
  }
  return mapped;
}

function getAuthUser(req: Request): string | undefined {
  try {
    const auth = getAuth(req);
    return auth?.userId || (req as any).auth?.userId;
  } catch (_e) {
    return (req as any).auth?.userId;
  }
}

// POST /api/agent/run
export const runAgent = async (req: Request, res: Response) => {
  const correlationId =
    (req.headers?.["x-correlation-id"] as string) ||
    `run_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const userId = getAuthUser(req);
  if (!userId) {
    const err = new AIError("AUTH_ERROR", "Unauthorized", { statusCode: 401 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  const { prompt, itemId, collectionId, conversationId } = req.body ?? {};
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    const err = new AIError("VALIDATION_ERROR", "Prompt string is required", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (prompt.trim().length > MAX_AGENT_PROMPT_LENGTH) {
    const err = new AIError("VALIDATION_ERROR", `Prompt must be at most ${MAX_AGENT_PROMPT_LENGTH} characters`, { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (itemId !== undefined && itemId !== null && itemId !== "" && !isValidObjectId(itemId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid itemId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (collectionId !== undefined && collectionId !== null && collectionId !== "" && !isValidObjectId(collectionId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid collectionId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (conversationId !== undefined && conversationId !== null && conversationId !== "" && !isValidObjectId(conversationId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid conversationId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  // Recover any stale runs opportunistically
  await recoverStaleAgentRuns().catch(() => {});

  // Duplicate request check
  if (conversationId && mongoose.Types.ObjectId.isValid(conversationId)) {
    const active = await findActiveAgentRun(userId, conversationId);
    if (active && Date.now() - new Date(active.startedAt).getTime() < 120000) {
      const err = new AIError("DUPLICATE_REQUEST", "An agent task is already in progress for this conversation", { statusCode: 409 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }
  }

  let agentRun: any = null;

  try {
    logAIEvent("AI_REQUEST_START", { correlationId, userId, task: "agent_orchestration" });

    // 1. Resolve conversation (or create if new)
    const targetConversation = await getOrCreateConversation(
      userId,
      conversationId,
      prompt.trim()
    );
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
      userMsg = await saveUserMessage(targetConversation._id, prompt.trim());
    } catch (saveErr: any) {
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist user message", {
        statusCode: 500,
        cause: saveErr,
      });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    // 4. Create AgentRun record
    agentRun = await AgentRun.create({
      userId,
      conversationId: targetConversation._id,
      correlationId,
      originalQuestion: prompt.trim(),
      status: "running",
      startedAt: new Date(),
      iterations: 0,
      steps: [],
      sources: [],
    });

    logAIEvent("AGENT_LIFECYCLE", {
      correlationId,
      agentRunId: agentRun._id.toString(),
      status: "started",
    });

    const persistedSteps: IAgentStepPersisted[] = [];

    // 5. Run Agent Task with conversational history
    const result = await runAgentTask(
      prompt.trim(),
      userId,
      typeof itemId === "string" ? itemId : undefined,
      typeof collectionId === "string" ? collectionId : undefined,
      previousMessages,
      (event: AgentProgressEvent) => {
        if (event.type === "agent_step") {
          persistedSteps.push({
            stepIndex: event.iteration,
            tool: event.tool,
            statusSummary: event.status,
            createdAt: new Date(),
          });
        } else if (event.type === "agent_tool_start" && persistedSteps.length > 0) {
          const last = persistedSteps[persistedSteps.length - 1];
          last.sanitizedInput = event.sanitizedInput;
        } else if (event.type === "agent_tool_result" && persistedSteps.length > 0) {
          const last = persistedSteps[persistedSteps.length - 1];
          last.resultCount = event.resultCount;
          last.latencyMs = event.latencyMs;
        } else if (event.type === "agent_evidence" && persistedSteps.length > 0) {
          const last = persistedSteps[persistedSteps.length - 1];
          last.evidenceItemIds = event.itemIds;
        } else if (event.type === "agent_evaluation" && persistedSteps.length > 0) {
          const last = persistedSteps[persistedSteps.length - 1];
          last.evaluation = {
            sufficient: event.sufficient,
            confidence: event.confidence,
            evidenceQuality: event.quality as any,
          };
        }
      }
    );

    const mappedSources = mapPersistedSources(result.sources);

    if (!result.answer || !result.answer.trim()) {
      throw new AIError("PROVIDER_STREAM_ERROR", "Final answer synthesis returned an empty response. Please retry.", {
        statusCode: 502,
        retryable: true,
      });
    }

    // 6. Save assistant message to database with sources and agentRunId
    try {
      await saveAssistantMessage(targetConversation._id, result.answer, {
        sources: mappedSources,
        agentRunId: agentRun._id,
        agentSteps: persistedSteps.map((s) => ({
          stepIndex: s.stepIndex,
          tool: s.tool,
          sanitizedInput: s.sanitizedInput,
          statusSummary: s.statusSummary,
        })),
        telemetry: result.telemetry,
      });

      // Phase 12.2: Asynchronous durable memory extraction hook (non-blocking, full provenance)
      extractMemoriesFromTurn(userId, prompt.trim(), result.answer, previousMessages, {
        conversationId: targetConversation._id.toString(),
        messageId: userMsg?._id?.toString(),
        tenantId: userId,
      }).catch((memErr) => {
        console.warn("[AgentController] Background memory extraction skipped or failed:", memErr?.message);
      });
    } catch (saveErr: any) {
      if (agentRun) {
        await transitionAgentRunStatus(agentRun._id, "running", "failed", {
          completedAt: new Date(),
          error: "Failed to persist assistant message",
        }).catch(() => {});
      }
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist assistant message", {
        statusCode: 500,
        cause: saveErr,
      });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }

    // 7. Atomically complete AgentRun record
    await transitionAgentRunStatus(agentRun._id, "running", "completed", {
      completedAt: new Date(),
      iterations: persistedSteps.length,
      steps: persistedSteps,
      sources: mappedSources,
      telemetry: result.telemetry,
      plan: result.plan,
      finalAnswer: result.answer,
    });

    logAIEvent("AGENT_LIFECYCLE", {
      correlationId,
      agentRunId: agentRun._id.toString(),
      status: "completed",
    });

    logAIEvent("AI_REQUEST_COMPLETE", {
      correlationId,
      userId,
      latencyMs: result.telemetry?.totalLatencyMs,
      tokens: result.telemetry?.totalTokens,
    });

    await logActivity(
      userId,
      "chat_started",
      `Executed Agent Task: "${prompt.slice(0, 50)}..."`,
      itemId,
      { stepsCount: result.steps.length, conversationId: targetConversation._id }
    );

    return res.status(200).json({
      success: true,
      data: {
        ...result,
        agentRunId: agentRun._id,
        conversationId: targetConversation._id,
        title: targetConversation.title,
        correlationId,
      },
    });
  } catch (err: any) {
    const aiErr = classifyError(err);
    const safe = sanitizeAIError(aiErr, correlationId);

    if (agentRun) {
      await transitionAgentRunStatus(agentRun._id, "running", "failed", {
        completedAt: new Date(),
        error: safe.payload.message,
      }).catch(() => {});
    }

    logAIEvent("AGENT_LIFECYCLE", {
      correlationId,
      agentRunId: agentRun?._id?.toString(),
      status: "failed",
    });

    logAIEvent("AI_REQUEST_FAILED", {
      correlationId,
      errorCode: safe.payload.errorCode,
      message: safe.payload.message,
    });

    return res.status(safe.statusCode).json(safe.payload);
  }
};

// POST /api/agent/stream
export const runAgentStream = async (req: Request, res: Response) => {
  const correlationId =
    (req.headers?.["x-correlation-id"] as string) ||
    `run_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const userId = getAuthUser(req);
  if (!userId) {
    const err = new AIError("AUTH_ERROR", "Unauthorized", { statusCode: 401 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  const { prompt, itemId, collectionId, conversationId } = req.body ?? {};
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    const err = new AIError("VALIDATION_ERROR", "Prompt string is required", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (prompt.trim().length > MAX_AGENT_PROMPT_LENGTH) {
    const err = new AIError("VALIDATION_ERROR", `Prompt must be at most ${MAX_AGENT_PROMPT_LENGTH} characters`, { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (itemId !== undefined && itemId !== null && itemId !== "" && !isValidObjectId(itemId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid itemId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (collectionId !== undefined && collectionId !== null && collectionId !== "" && !isValidObjectId(collectionId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid collectionId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }
  if (conversationId !== undefined && conversationId !== null && conversationId !== "" && !isValidObjectId(conversationId)) {
    const err = new AIError("VALIDATION_ERROR", "Invalid conversationId", { statusCode: 400 });
    const safe = sanitizeAIError(err, correlationId);
    return res.status(safe.statusCode).json(safe.payload);
  }

  // Recover stale runs opportunistically
  await recoverStaleAgentRuns().catch(() => {});

  // Duplicate check
  if (conversationId && mongoose.Types.ObjectId.isValid(conversationId)) {
    const active = await findActiveAgentRun(userId, conversationId);
    if (active && Date.now() - new Date(active.startedAt).getTime() < 120000) {
      const err = new AIError("DUPLICATE_REQUEST", "An agent task is already in progress for this conversation", { statusCode: 409 });
      const safe = sanitizeAIError(err, correlationId);
      return res.status(safe.statusCode).json(safe.payload);
    }
  }

  // Set SSE Headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const sendEvent = (event: string, data: any) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  let state: "idle" | "connecting" | "running" | "completed" | "cancelled" | "failed" = "idle";
  const abortController = new AbortController();
  let agentRun: any = null;
  const persistedSteps: IAgentStepPersisted[] = [];

  req.on("close", async () => {
    if (state !== "completed") {
      state = "cancelled";
      abortController.abort();
      if (agentRun) {
        try {
          await transitionAgentRunStatus(agentRun._id, "running", "cancelled", {
            completedAt: new Date(),
            error: "Client disconnected",
          });
        } catch (err) {
          console.error("[AgentStream] Failed to update run status to cancelled:", err);
        }
      }
      logAIEvent("AI_REQUEST_CANCELLED", {
        correlationId,
        userId,
        message: "Client closed connection during agent stream",
      });
    }
  });

  try {
    state = "connecting";
    logAIEvent("AI_REQUEST_START", { correlationId, userId, task: "agent_orchestration_stream" });

    // 1. Resolve conversation
    const targetConversation = await getOrCreateConversation(
      userId,
      conversationId,
      prompt.trim()
    );
    if (!targetConversation) {
      state = "failed";
      const err = new AIError("DATABASE_ERROR", "Conversation not found or unauthorized", { statusCode: 404 });
      sendEvent("error", sanitizeAIError(err, correlationId).payload);
      return res.end();
    }

    // 2. Load recent conversation history
    const previousMessages = conversationId
      ? await loadRecentConversationHistory(targetConversation._id, 6)
      : [];

    // 3. Save user message to database
    let userMsg: any;
    try {
      userMsg = await saveUserMessage(targetConversation._id, prompt.trim());
    } catch (saveErr: any) {
      state = "failed";
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist user message", {
        statusCode: 500,
        cause: saveErr,
      });
      sendEvent("error", sanitizeAIError(err, correlationId).payload);
      return res.end();
    }

    // 4. Create initial AgentRun document
    agentRun = await AgentRun.create({
      userId,
      conversationId: targetConversation._id,
      correlationId,
      originalQuestion: prompt.trim(),
      status: "running",
      startedAt: new Date(),
      iterations: 0,
      steps: [],
      sources: [],
    });

    state = "running";
    logAIEvent("AGENT_LIFECYCLE", {
      correlationId,
      agentRunId: agentRun._id.toString(),
      status: "started",
    });

    sendEvent("connection", {
      status: "connected",
      correlationId,
      agentRunId: agentRun._id.toString(),
    });

    sendEvent("agent_start", {
      question: prompt.trim(),
      conversationId: targetConversation._id.toString(),
      agentRunId: agentRun._id.toString(),
      correlationId,
    });

    // 5. Execute Agent with progress callback
    const result = await runAgentTask(
      prompt.trim(),
      userId,
      typeof itemId === "string" ? itemId : undefined,
      typeof collectionId === "string" ? collectionId : undefined,
      previousMessages,
      (event: AgentProgressEvent) => {
        // Strict Privacy: Never expose thoughts or internal reasoning!
        if (event.type === "agent_step") {
          persistedSteps.push({
            stepIndex: event.iteration,
            tool: event.tool,
            statusSummary: event.status,
            createdAt: new Date(),
          });
          sendEvent("agent_step", event);
        } else if (event.type === "agent_tool_start") {
          if (persistedSteps.length > 0) {
            persistedSteps[persistedSteps.length - 1].sanitizedInput = event.sanitizedInput;
          }
          sendEvent("agent_tool_start", event);
        } else if (event.type === "agent_tool_result") {
          if (persistedSteps.length > 0) {
            persistedSteps[persistedSteps.length - 1].resultCount = event.resultCount;
            persistedSteps[persistedSteps.length - 1].latencyMs = event.latencyMs;
          }
          sendEvent("agent_tool_result", event);
        } else if (event.type === "agent_evidence") {
          if (persistedSteps.length > 0) {
            persistedSteps[persistedSteps.length - 1].evidenceItemIds = event.itemIds;
          }
          sendEvent("agent_evidence", event);
        } else if (event.type === "agent_evaluation") {
          if (persistedSteps.length > 0) {
            persistedSteps[persistedSteps.length - 1].evaluation = {
              sufficient: event.sufficient,
              confidence: event.confidence,
              evidenceQuality: event.quality as any,
            };
          }
          sendEvent("agent_evaluation", event);
        } else if (event.type === "agent_final_start") {
          sendEvent("agent_final_start", event);
        } else if (event.type === "agent_final_token") {
          sendEvent("agent_final_token", event);
        } else if (event.type === "agent_complete") {
          sendEvent("agent_complete", event);
        }
      },
      abortController.signal
    );

    const mappedSources = mapPersistedSources(result.sources);

    if (!result.answer || !result.answer.trim()) {
      throw new AIError("PROVIDER_STREAM_ERROR", "Final answer synthesis returned an empty response. Please retry.", {
        statusCode: 502,
        retryable: true,
      });
    }

    // 6. Save assistant message with sources and trajectory steps
    let assistantMsg: any;
    try {
      assistantMsg = await saveAssistantMessage(
        targetConversation._id,
        result.answer,
        {
          sources: mappedSources,
          agentRunId: agentRun._id,
          agentSteps: persistedSteps.map((s) => ({
            stepIndex: s.stepIndex,
            tool: s.tool,
            sanitizedInput: s.sanitizedInput,
            statusSummary: s.statusSummary,
          })),
          telemetry: result.telemetry,
        }
      );

      // Phase 12.2: Asynchronous durable memory extraction hook (non-blocking, full provenance)
      extractMemoriesFromTurn(userId, prompt.trim(), result.answer, previousMessages, {
        conversationId: targetConversation._id.toString(),
        messageId: userMsg?._id?.toString(),
        tenantId: userId,
      }).catch((memErr) => {
        console.warn("[AgentController:Stream] Background memory extraction skipped or failed:", memErr?.message);
      });
    } catch (saveErr: any) {
      state = "failed";
      if (agentRun) {
        await transitionAgentRunStatus(agentRun._id, "running", "failed", {
          completedAt: new Date(),
          error: "Failed to persist assistant message",
        }).catch(() => {});
      }
      const err = new AIError("PERSISTENCE_ERROR", "Failed to persist assistant message", {
        statusCode: 500,
        cause: saveErr,
      });
      sendEvent("error", sanitizeAIError(err, correlationId).payload);
      return res.end();
    }

    // 7. Atomically complete AgentRun
    state = "completed";
    await transitionAgentRunStatus(agentRun._id, "running", "completed", {
      completedAt: new Date(),
      iterations: persistedSteps.length,
      steps: persistedSteps,
      sources: mappedSources,
      telemetry: result.telemetry,
      plan: result.plan,
      finalAnswer: result.answer,
    });

    logAIEvent("AGENT_LIFECYCLE", {
      correlationId,
      agentRunId: agentRun._id.toString(),
      status: "completed",
    });

    logAIEvent("AI_REQUEST_COMPLETE", {
      correlationId,
      userId,
      latencyMs: result.telemetry?.totalLatencyMs,
      tokens: result.telemetry?.totalTokens,
    });

    sendEvent("sources", { sources: mappedSources });

    sendEvent("done", {
      conversationId: targetConversation._id.toString(),
      messageId: assistantMsg?._id?.toString(),
      agentRunId: agentRun._id.toString(),
      title: targetConversation.title,
      answer: result.answer,
      telemetry: result.telemetry,
      correlationId,
    });

    res.end();
  } catch (err: any) {
    if (abortController.signal.aborted || (err as any)?.code === "CLIENT_ABORTED") {
      state = "cancelled";
      if (agentRun) {
        await transitionAgentRunStatus(agentRun._id, "running", "cancelled", {
          completedAt: new Date(),
          error: "Client aborted request",
        }).catch(() => {});
      }
      logAIEvent("AI_REQUEST_CANCELLED", { correlationId, userId, message: "Agent stream cancelled" });
      if (!res.writableEnded) {
        const safe = sanitizeAIError(new AIError("CLIENT_ABORTED", "Agent execution cancelled", { statusCode: 499 }), correlationId);
        sendEvent("error", safe.payload);
      }
    } else {
      state = "failed";
      const aiErr = classifyError(err);
      const safe = sanitizeAIError(aiErr, correlationId);
      if (agentRun) {
        await transitionAgentRunStatus(agentRun._id, "running", "failed", {
          completedAt: new Date(),
          error: safe.payload.message,
        }).catch(() => {});
      }
      logAIEvent("AI_REQUEST_FAILED", {
        correlationId,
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

// GET /api/agent/runs/:id
export const getAgentRun = async (req: Request, res: Response) => {
  const userId = getAuthUser(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const runId = getRouteParam(req.params.id);
  if (!isValidObjectId(runId)) {
    return res.status(400).json({ success: false, error: "Invalid run ID" });
  }

  // Recover stale runs opportunistically
  await recoverStaleAgentRuns().catch(() => {});

  try {
    // Tenant isolation: only return if userId matches!
    const run = await AgentRun.findOne({ _id: runId, userId });
    if (!run) {
      return res.status(404).json({ success: false, error: "Agent run not found or unauthorized" });
    }

    return res.status(200).json({
      success: true,
      data: run,
    });
  } catch (err: any) {
    console.error("getAgentRun error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to retrieve agent run" });
  }
};
