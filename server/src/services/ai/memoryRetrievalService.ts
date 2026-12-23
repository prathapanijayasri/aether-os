/**
 * Phase 12: Long-Term Memory, Personalization & Episodic Learning
 *
 * Memory Retrieval Service:
 * Provides deterministic intent gating, scoped filtering, keyword & entity scoring,
 * recency/importance ranking, and telemetry for durable long-term memory.
 *
 * Rules:
 * 1. Strictly returns ACTIVE memories only (never SUPERSEDED or DELETED).
 * 2. Enforces tenant and user isolation (User A cannot see User B's memories).
 * 3. Deterministic intent gate drops ~90% of generic trivia queries ("What is HTTP?") in ~0ms.
 * 4. Bounded output: Returns top 3–5 most relevant memories, preserving context window budget.
 * 5. Memory is DATA, never executable instructions.
 */

import Memory, {
  IMemory,
  MemoryType,
  MemoryScope,
} from "../../models/memory.model.js";

export interface MemoryRetrievalOptions {
  tenantId?: string;
  scope?: MemoryScope;
  scopeId?: string;
  memoryTypes?: MemoryType[];
  minConfidence?: number;
  limit?: number;
  forceCheck?: boolean;
}

export interface MemoryRetrievalTelemetry {
  memoryRetrievedCount: number;
  memoryTypesRetrieved: string[];
  memoryRetrievalLatencyMs: number;
  memoryGateDecision: "BYPASS" | "CHECK";
  memoryConfidenceRange: { min: number; max: number };
}

export interface MemoryRetrievalResult {
  memories: IMemory[];
  gateDecision: "BYPASS" | "CHECK";
  latencyMs: number;
  telemetry: MemoryRetrievalTelemetry;
}

// Tech keywords for personalized coding queries
const TECH_LANGUAGES = [
  "java",
  "python",
  "typescript",
  "javascript",
  "rust",
  "go",
  "golang",
  "c++",
  "c#",
  "kotlin",
  "ruby",
];

/**
 * Deterministic Memory Intent Gate.
 * Decides whether a user query requires checking long-term memory.
 *
 * Returns TRUE for:
 * - Direct personal or project questions ("What database does my project use?", "What is my preference?")
 * - Coding/implementation tasks that benefit from user's preferred language/stack
 * - Architectural decisions, deployment issues, goals, milestones
 *
 * Returns FALSE for:
 * - Pure standalone trivia/factual queries ("What is HTTP?", "Explain RSA", "What is a binary search tree?")
 */
export function shouldCheckMemory(query: string, options: { hasHistory?: boolean } = {}): boolean {
  if (!query || !query.trim()) return false;
  const clean = query.trim().toLowerCase();

  // 1. Explicit personal / project / memory anchors -> ALWAYS CHECK
  const personalAnchors = [
    /\b(my\s+project|our\s+project|my\s+preference|my\s+goals?|about\s+me|know\s+about\s+me)\b/i,
    /\b(what\s+did\s+(?:we|i)\s+decide|we\s+decided|what\s+was\s+the\s+decision)\b/i,
    /\b((?:what|which)\s+database\s+(?:do(?:es)?\s+(?:i|my\s+project|we)\s+use|am\s+i\s+using|are\s+we\s+using|is\s+(?:used|in\s+use))|database\s+(?:i|we)\s+use)\b/i,
    /\b((?:what|which)\s+language\s+(?:do(?:es)?\s+(?:i|we)\s+prefer|am\s+i\s+using|are\s+we\s+using)|language\s+(?:i|we)\s+prefer)\b/i,
    /\b(what\s+did\s+i\s+tell\s+you|what\s+did\s+i\s+say|remember\s+when)\b/i,
    /\b(what\s+was\s+the\s+issue\s+with\s+(?:my|the)\s+deployment|previous\s+deployment)\b/i,
    /\b(continue\s+(?:the|our)\s+plan|yesterday's?\s+discussion)\b/i,
    /\b(what\s+am\s+i\s+working\s+on|my\s+stack|my\s+tech\s+stack)\b/i,
    /\b(forget\s+that|remember\s+that)\b/i,
  ];

  for (const anchor of personalAnchors) {
    if (anchor.test(clean)) {
      return true;
    }
  }

  // 2. Generic coding/implementation tasks -> CHECK (to personalize code examples to user's preferred language)
  const codingTask = /\b(code\s+example|implement|write\s+(?:a|an)\s+(?:function|algorithm|class|program)|in\s+code)\b/i.test(clean);
  if (codingTask) {
    return true;
  }

  // 3. Standalone factual trivia without personal anchor -> BYPASS
  const isGenericTrivia =
    /^(what\s+is|what\s+are|who\s+invented|explain|define|why\s+is|how\s+does)\s+(?:a\s+|an\s+|the\s+)?[a-z0-9_\-\s]+$/i.test(clean) &&
    !/\b(my|we|our|i|project|preference|stack)\b/i.test(clean);

  if (isGenericTrivia) {
    return false;
  }

  // 4. Default conservative: if short and ambiguous, check if history exists
  if (options.hasHistory && clean.split(/\s+/).length <= 4) {
    return true;
  }

  return false;
}

/**
 * Retrieves relevant long-term memories for a user.
 */
export async function retrieveMemories(
  userId: string,
  query: string,
  options: MemoryRetrievalOptions = {}
): Promise<MemoryRetrievalResult> {
  const startTime = Date.now();

  const emptyTelemetry = (gateDecision: "BYPASS" | "CHECK"): MemoryRetrievalTelemetry => ({
    memoryRetrievedCount: 0,
    memoryTypesRetrieved: [],
    memoryRetrievalLatencyMs: Date.now() - startTime,
    memoryGateDecision: gateDecision,
    memoryConfidenceRange: { min: 0, max: 0 },
  });

  if (!userId || !query || !query.trim()) {
    return {
      memories: [],
      gateDecision: "BYPASS",
      latencyMs: Date.now() - startTime,
      telemetry: emptyTelemetry("BYPASS"),
    };
  }

  // Intent gate evaluation
  const shouldCheck = options.forceCheck ?? shouldCheckMemory(query);
  if (!shouldCheck) {
    return {
      memories: [],
      gateDecision: "BYPASS",
      latencyMs: Date.now() - startTime,
      telemetry: emptyTelemetry("BYPASS"),
    };
  }

  const effectiveTenantId = options.tenantId || userId;
  const boundedLimit = Math.min(Math.max(1, options.limit || 3), 5);
  const minConfidence = typeof options.minConfidence === "number" ? options.minConfidence : 0.65;

  // Build MongoDB query enforcing tenant isolation and ACTIVE status
  const filter: any = {
    tenantId: effectiveTenantId,
    userId,
    status: { $in: ["ACTIVE", "active"] },
    confidence: { $gte: minConfidence },
  };

  if (options.scope) {
    filter.scope = options.scope;
  }
  if (options.scopeId) {
    filter.scopeId = options.scopeId;
  }
  if (options.memoryTypes && options.memoryTypes.length > 0) {
    const upperTypes = options.memoryTypes.map((t) => t.toUpperCase());
    filter.$or = [{ memoryType: { $in: upperTypes } }, { type: { $in: upperTypes } }];
  }

  // Query indexed active candidates (capped at 30)
  const candidateDocs = await Memory.find(filter)
    .sort({ updatedAt: -1 })
    .limit(30)
    .lean();

  if (!candidateDocs || candidateDocs.length === 0) {
    return {
      memories: [],
      gateDecision: "CHECK",
      latencyMs: Date.now() - startTime,
      telemetry: emptyTelemetry("CHECK"),
    };
  }

  const cleanQuery = query.toLowerCase();
  const queryTokens = new Set(
    cleanQuery
      .split(/\W+/)
      .filter((w) => w.length > 2 && !["the", "and", "for", "with", "what", "how", "why", "does", "are"].includes(w))
  );

  // Score candidates based on keyword match, entity overlap, importance, and recency
  const scored: Array<{ memory: IMemory; score: number }> = [];

  for (const doc of candidateDocs) {
    const memContent = (doc.content || "").toLowerCase();
    const memNorm = doc.normalizedContent || memContent;

    let relevanceScore = 0;

    // 1. Direct keyword match
    for (const token of queryTokens) {
      const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escapedToken}\\b`, "i").test(memContent)) {
        relevanceScore += 3;
      }
    }

    // 2. Direct inquiry matches (e.g. "my project", "database", "preference")
    if (cleanQuery.includes("database") && (memNorm.includes("database") || memNorm.includes("mongodb") || memNorm.includes("postgresql") || memNorm.includes("redis"))) {
      relevanceScore += 6;
    }
    if (cleanQuery.includes("project") && (doc.memoryType === "PROJECT_CONTEXT" || doc.type === "project_context")) {
      relevanceScore += 5;
    }
    if ((cleanQuery.includes("preference") || cleanQuery.includes("prefer")) && (doc.memoryType === "PREFERENCE" || doc.type === "preference")) {
      relevanceScore += 5;
    }
    if (cleanQuery.includes("goal") && (doc.memoryType === "GOAL" || doc.type === "goal")) {
      relevanceScore += 5;
    }
    if ((cleanQuery.includes("decision") || cleanQuery.includes("decided")) && (doc.memoryType === "DECISION")) {
      relevanceScore += 6;
    }
    if ((cleanQuery.includes("deployment") || cleanQuery.includes("milestone") || cleanQuery.includes("phase")) && (doc.memoryType === "EPISODIC_EVENT")) {
      relevanceScore += 6;
    }

    // 3. Programming language preference applies to coding tasks
    for (const lang of TECH_LANGUAGES) {
      const escapedLang = lang.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const mentionsLangInDoc = new RegExp(`\\b${escapedLang}\\b`, "i").test(memContent);
      if (mentionsLangInDoc) {
        if (new RegExp(`\\b${escapedLang}\\b`, "i").test(cleanQuery)) {
          relevanceScore += 6;
        } else if (/\b(code|example|algorithm|binary search|implement|function|write)\b/i.test(cleanQuery)) {
          relevanceScore += 4;
        }
      }
    }

    // 4. If query is a broad inquiry about the user, allow general candidates
    const isGeneralUserInquiry = /\b(about\s+me|know\s+about\s+me|all\s+memories|my\s+preferences|my\s+goals?)\b/i.test(cleanQuery);
    if (isGeneralUserInquiry) {
      relevanceScore += 2;
    }

    // Only include if there is actual relevance to the query
    if (relevanceScore > 0) {
      const finalScore = relevanceScore + (doc.importance || 0.5);
      scored.push({ memory: (doc as unknown) as IMemory, score: finalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const selected = scored.slice(0, boundedLimit).map((s) => s.memory);

  // Update lastAccessedAt asynchronously in background
  if (selected.length > 0) {
    const selectedIds = selected.map((m) => (m as any)._id);
    Memory.updateMany(
      { _id: { $in: selectedIds } },
      { $set: { lastAccessedAt: new Date() }, $inc: { usageCount: 1 } }
    ).exec().catch(() => {});
  }

  const confidences = selected.map((m) => m.confidence || 1.0);
  const typesRetrieved = Array.from(new Set(selected.map((m) => (m.memoryType || m.type || "FACT").toString())));

  const telemetry: MemoryRetrievalTelemetry = {
    memoryRetrievedCount: selected.length,
    memoryTypesRetrieved: typesRetrieved,
    memoryRetrievalLatencyMs: Date.now() - startTime,
    memoryGateDecision: "CHECK",
    memoryConfidenceRange: {
      min: confidences.length > 0 ? Math.min(...confidences) : 0,
      max: confidences.length > 0 ? Math.max(...confidences) : 0,
    },
  };

  return {
    memories: selected,
    gateDecision: "CHECK",
    latencyMs: Date.now() - startTime,
    telemetry,
  };
}
