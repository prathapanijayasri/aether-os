/**
 * Phase 12: Long-Term Memory, Personalization & Episodic Learning
 *
 * Unified Memory Service Façade:
 * Coordinates extraction, persistence, conflict supersession, and retrieval
 * while ensuring 100% backward compatibility with existing endpoints and tools.
 */

import mongoose from "mongoose";
import Memory, {
  IMemory,
  MemoryType,
  MemoryScope,
  MemorySource,
  MemoryStatus,
  normalizeMemoryContent,
} from "../../models/memory.model.js";
import {
  extractMemoriesDeterministic,
  extractMemoriesLlmAssisted,
  sanitizeMemoryPayload,
  ExtractedMemoryDraft,
  ExtractMemoryOptions,
} from "./memoryExtractionService.js";
import {
  persistMemory,
  deleteMemoryById,
  deleteMemoriesByScope,
  deleteMemoriesByType,
  deleteAllUserMemories,
  getActiveMemories,
  PersistMemoryResult,
} from "./memoryPersistenceService.js";
import {
  retrieveMemories,
  shouldCheckMemory,
  MemoryRetrievalOptions,
  MemoryRetrievalResult,
  MemoryRetrievalTelemetry,
} from "./memoryRetrievalService.js";

// Re-export core types and sub-services
export interface TurnExtractionOptions {
  conversationId?: string;
  messageId?: string;
  tenantId?: string;
  scope?: MemoryScope;
  scopeId?: string;
}

export type {
  IMemory,
  MemoryType,
  MemoryScope,
  MemorySource,
  MemoryStatus,
  ExtractedMemoryDraft,
  ExtractMemoryOptions,
  PersistMemoryResult,
  MemoryRetrievalOptions,
  MemoryRetrievalResult,
  MemoryRetrievalTelemetry,
};

export {
  normalizeMemoryContent,
  extractMemoriesDeterministic,
  extractMemoriesLlmAssisted,
  sanitizeMemoryPayload,
  persistMemory,
  deleteMemoryById,
  deleteMemoriesByScope,
  deleteMemoriesByType,
  deleteAllUserMemories,
  getActiveMemories,
  retrieveMemories,
  shouldCheckMemory,
};

/**
 * Fast relevance scoring for user memories against a question or query.
 * Backward compatible wrapper delegating to memoryRetrievalService.
 * Evaluates the deterministic intent gate by default unless explicitly overridden.
 */
export async function findRelevantMemories(
  userId: string,
  query: string,
  limit: number = 5,
  options: { forceCheck?: boolean; tenantId?: string } = {}
): Promise<IMemory[]> {
  const result = await retrieveMemories(userId, query, {
    limit,
    forceCheck: options.forceCheck,
    tenantId: options.tenantId,
  });
  return result.memories;
}

/**
 * Saves an explicit or confirmed memory with duplicate detection and conflict supersession.
 * Backward compatible wrapper delegating to memoryPersistenceService.
 */
export async function saveExplicitMemory(
  userId: string,
  data: {
    content: string;
    type?: MemoryType;
    confidence?: number;
    source?: MemorySource;
    conversationId?: string;
    messageId?: string;
    scope?: MemoryScope;
    scopeId?: string;
    tenantId?: string;
    importance?: number;
  }
): Promise<IMemory> {
  const cleanContent = sanitizeMemoryPayload(data.content || "").clean;
  if (!cleanContent) {
    throw new Error("Memory content cannot be empty");
  }

  const memoryType = (data.type || "PREFERENCE") as MemoryType;
  const confidence = typeof data.confidence === "number" ? Math.min(Math.max(0, data.confidence), 1) : 1.0;
  const importance = typeof data.importance === "number" ? data.importance : 0.8;

  const draft: ExtractedMemoryDraft = {
    content: cleanContent,
    memoryType,
    confidence,
    importance,
    scope: data.scope || "USER",
    scopeId: data.scopeId,
    sourceType: (data.source === "inferred" ? "ASSISTANT_INFERENCE" : "USER_MESSAGE") as any,
    sourceMessageId: data.messageId,
    sourceConversationId: data.conversationId,
    extractionMethod: "DETERMINISTIC",
  };

  const result = await persistMemory(userId, draft, data.tenantId);
  return result.memory;
}

/**
 * Extracts and persists memories from a conversation turn.
 * Uses fast deterministic extraction first, with bounded LLM fallback for ambiguous durable cues.
 * Preserves complete audit provenance (sourceMessageId, conversationId, tenantId).
 */
export async function extractMemoriesFromTurn(
  userId: string,
  userMessage: string,
  _assistantMessage?: string,
  history: any[] = [],
  options: TurnExtractionOptions = {}
): Promise<IMemory[]> {
  if (!userId || !userMessage || !userMessage.trim()) {
    return [];
  }

  const extractionOpts: ExtractMemoryOptions = {
    conversationId: options.conversationId,
    messageId: options.messageId,
    scope: options.scope,
    scopeId: options.scopeId,
  };

  // 1. Try high-speed deterministic extraction (~0ms)
  let drafts = extractMemoriesDeterministic(userMessage, extractionOpts);

  // 2. If no deterministic extraction found, attempt selective LLM-assisted extraction
  if (drafts.length === 0) {
    drafts = await extractMemoriesLlmAssisted(userMessage, history, extractionOpts);
  }

  if (drafts.length === 0) {
    return [];
  }

  const saved: IMemory[] = [];
  for (const draft of drafts) {
    if (draft.confidence >= 0.65) {
      const result = await persistMemory(userId, draft, options.tenantId);
      saved.push(result.memory);
    }
  }

  return saved;
}

/**
 * Handles explicit user forget requests (e.g., "Forget that I prefer Java", "Forget that database preference").
 */
export async function forgetMemory(
  userId: string,
  queryOrId: string,
  tenantId?: string
): Promise<{ success: boolean; count: number }> {
  if (!userId || !queryOrId || !queryOrId.trim()) {
    return { success: false, count: 0 };
  }

  const clean = queryOrId.trim();

  // 1. If query is a valid ObjectId, delete that specific memory
  if (mongoose.Types.ObjectId.isValid(clean)) {
    const res = await deleteMemoryById(userId, clean, tenantId);
    return { success: res.success, count: res.deletedCount };
  }

  // 2. Keyword/semantic match across active memories
  const activeMemories = await Memory.find({
    userId,
    status: { $in: ["ACTIVE", "active"] },
  });

  const rawKeywords = clean
    .toLowerCase()
    .replace(/\b(forget|remove|delete|that|my|i|what|you|know|about|preference|project)\b/g, "")
    .trim()
    .split(/\W+/)
    .filter((w) => w.length >= 3);

  const stems = new Set<string>();
  for (const kw of rawKeywords) {
    stems.add(kw);
    if (kw.endsWith("ing") && kw.length > 4) {
      stems.add(kw.slice(0, -3));
      stems.add(kw.slice(0, -3) + "e");
    }
    if (kw.endsWith("ence") && kw.length > 5) {
      stems.add(kw.slice(0, -4));
    }
    if (kw.endsWith("s") && kw.length > 3) {
      stems.add(kw.slice(0, -1));
    }
    if (kw === "database" || kw === "db") {
      ["mongodb", "postgresql", "postgres", "mysql", "redis"].forEach((d) => stems.add(d));
    }
    if (kw === "language" || kw === "languages") {
      ["python", "java", "javascript", "typescript", "rust", "golang", "c++"].forEach((l) => stems.add(l));
    }
  }

  let deletedCount = 0;
  for (const mem of activeMemories) {
    const memContent = mem.content.toLowerCase();
    const matches = Array.from(stems).some((term) => {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`\\b${escaped}\\b`, "i").test(memContent);
    });

    if (matches) {
      mem.status = "DELETED";
      await mem.save();
      deletedCount++;
      console.log(`[MemoryService] Deleted memory on user forget request: "${mem.content}"`);
    }
  }

  return { success: true, count: deletedCount };
}

/**
 * Updates an existing memory with strict tenant boundary verification.
 */
export async function updateMemory(
  userId: string,
  memoryId: string,
  updates: {
    content?: string;
    type?: MemoryType;
    status?: MemoryStatus;
  },
  tenantId?: string
): Promise<IMemory | null> {
  if (!userId || !memoryId || !mongoose.Types.ObjectId.isValid(memoryId)) {
    return null;
  }

  const query: any = { _id: memoryId, userId };
  if (tenantId) {
    query.tenantId = tenantId;
  }

  const memory = await Memory.findOne(query);
  if (!memory) {
    return null;
  }

  if (updates.content) {
    memory.content = sanitizeMemoryPayload(updates.content).clean;
    memory.normalizedContent = normalizeMemoryContent(memory.content);
  }
  if (updates.type) {
    memory.memoryType = updates.type.toUpperCase() as MemoryType;
    memory.type = memory.memoryType;
  }
  if (updates.status) {
    memory.status = updates.status.toUpperCase() as MemoryStatus;
  }

  await memory.save();
  return memory;
}
