/**
 * Phase 10: Tool Router, Budgets & Deterministic Shortcuts
 *
 * Enforces task-level server-authoritative tool call budgets.
 * Prevents unnecessary multi-tool invocation (shotgunning) and enforces tool specialization.
 *
 * The server is authoritative: the LLM cannot exceed or escalate its own tool budget.
 */

import type { ToolName } from "../agentTypes.js";

export interface TaskToolBudget {
  maxRetrievalCalls: number;
  maxTotalCalls: number;
  allowedTools: ToolName[];
  perToolLimits?: Partial<Record<ToolName, number>>;
  maxReplans?: number;
}

export const TASK_TOOL_BUDGETS: Record<string, TaskToolBudget> = {
  SIMPLE_QA: {
    maxRetrievalCalls: 2,
    maxTotalCalls: 2,
    allowedTools: ["search_knowledge", "search_memory", "get_knowledge_item", "final_answer"],
    perToolLimits: {
      search_knowledge: 2,
      search_memory: 1,
      get_knowledge_item: 1,
      web_search: 0,
      search_knowledge_graph: 0,
    },
    maxReplans: 1,
  },
  SINGLE_DOCUMENT: {
    maxRetrievalCalls: 2,
    maxTotalCalls: 2,
    allowedTools: ["get_knowledge_item", "search_knowledge", "final_answer"],
    perToolLimits: {
      get_knowledge_item: 2,
      search_knowledge: 1,
      web_search: 0,
      search_knowledge_graph: 0,
    },
    maxReplans: 1,
  },
  COMPARISON: {
    maxRetrievalCalls: 4,
    maxTotalCalls: 5,
    allowedTools: ["compare_knowledge", "search_knowledge", "search_knowledge_graph", "final_answer"],
    perToolLimits: {
      compare_knowledge: 2,
      search_knowledge: 3,
      search_knowledge_graph: 2,
      web_search: 0,
    },
    maxReplans: 2,
  },
  MULTI_HOP: {
    maxRetrievalCalls: 5,
    maxTotalCalls: 6,
    allowedTools: ["search_knowledge_graph", "search_knowledge", "get_knowledge_item", "final_answer"],
    perToolLimits: {
      search_knowledge_graph: 3,
      search_knowledge: 2,
      get_knowledge_item: 2,
      web_search: 0,
    },
    maxReplans: 2,
  },
  RESEARCH: {
    maxRetrievalCalls: 6,
    maxTotalCalls: 8,
    allowedTools: [
      "search_knowledge",
      "search_knowledge_graph",
      "web_search",
      "refine_search",
      "compare_knowledge",
      "get_knowledge_item",
      "list_knowledge_items",
      "final_answer",
    ],
    perToolLimits: {
      web_search: 3,
      search_knowledge: 4,
      search_knowledge_graph: 3,
      refine_search: 2,
    },
    maxReplans: 2,
  },
  ANALYSIS: {
    maxRetrievalCalls: 5,
    maxTotalCalls: 6,
    allowedTools: [
      "search_knowledge",
      "search_knowledge_graph",
      "compare_knowledge",
      "get_knowledge_item",
      "final_answer",
    ],
    perToolLimits: {
      search_knowledge: 3,
      search_knowledge_graph: 2,
      compare_knowledge: 2,
      web_search: 0,
    },
    maxReplans: 2,
  },
  MEMORY_TASK: {
    maxRetrievalCalls: 2,
    maxTotalCalls: 3,
    allowedTools: ["search_memory", "save_memory", "update_memory", "delete_memory", "final_answer"],
    perToolLimits: {
      search_memory: 2,
      save_memory: 1,
      update_memory: 1,
      delete_memory: 1,
      web_search: 0,
      search_knowledge_graph: 0,
    },
    maxReplans: 1,
  },
  GRAPH_TASK: {
    maxRetrievalCalls: 4,
    maxTotalCalls: 5,
    allowedTools: ["search_knowledge_graph", "search_knowledge", "final_answer"],
    perToolLimits: {
      search_knowledge_graph: 3,
      search_knowledge: 2,
      web_search: 0,
    },
    maxReplans: 2,
  },
  DEFAULT: {
    maxRetrievalCalls: 4,
    maxTotalCalls: 6,
    allowedTools: [
      "search_knowledge",
      "search_knowledge_graph",
      "search_memory",
      "web_search",
      "get_knowledge_item",
      "list_knowledge_items",
      "compare_knowledge",
      "refine_search",
      "final_answer",
    ],
    perToolLimits: {
      web_search: 2,
      search_knowledge_graph: 2,
      search_knowledge: 3,
      search_memory: 2,
    },
    maxReplans: 2,
  },
};

/**
 * Returns the tool budget configuration for a task type.
 */
export function getTaskToolBudget(taskType?: string): TaskToolBudget {
  if (!taskType) return TASK_TOOL_BUDGETS.DEFAULT;
  const upper = taskType.toUpperCase().trim();
  return TASK_TOOL_BUDGETS[upper] || TASK_TOOL_BUDGETS.DEFAULT;
}

/**
 * Validates whether an intended tool call conforms to server-authoritative budgets.
 */
export function validateToolBudget(
  taskType: string,
  currentCallsCount: number,
  tool: ToolName,
  perToolCounts?: Partial<Record<ToolName, number>>
): { allowed: boolean; reason?: string } {
  if (tool === "final_answer") {
    return { allowed: true };
  }

  const budget = getTaskToolBudget(taskType);

  // 1. Total call budget check
  if (currentCallsCount >= budget.maxTotalCalls) {
    return {
      allowed: false,
      reason: `Task tool call limit reached (${budget.maxTotalCalls} calls max for task type "${taskType}"). Forcing final_answer.`,
    };
  }

  // 2. Allowed tool check
  if (!budget.allowedTools.includes(tool)) {
    return {
      allowed: false,
      reason: `Tool "${tool}" is not permitted for task type "${taskType}". Allowed tools: [${budget.allowedTools.join(", ")}].`,
    };
  }

  // 3. Per-tool limit check
  if (perToolCounts && budget.perToolLimits) {
    const limit = budget.perToolLimits[tool];
    if (limit !== undefined) {
      const currentCount = perToolCounts[tool] || 0;
      if (currentCount >= limit) {
        return {
          allowed: false,
          reason: `Per-tool limit reached for "${tool}" (${limit} calls max for task type "${taskType}").`,
        };
      }
    }
  }

  return { allowed: true };
}

/**
 * Validates whether replanning is permitted within the replan budget.
 */
export function validateReplanBudget(
  taskType: string,
  currentReplansCount: number,
  currentToolCallsCount?: number
): { allowed: boolean; reason?: string } {
  const budget = getTaskToolBudget(taskType);
  const maxReplans = budget.maxReplans !== undefined ? budget.maxReplans : 2;

  if (currentReplansCount >= maxReplans) {
    return {
      allowed: false,
      reason: `Replan budget exhausted (${currentReplansCount}/${maxReplans} for task type "${taskType}").`,
    };
  }

  if (currentToolCallsCount !== undefined && currentToolCallsCount >= budget.maxTotalCalls) {
    return {
      allowed: false,
      reason: `Total tool budget exhausted (${currentToolCallsCount}/${budget.maxTotalCalls}). Cannot replan.`,
    };
  }

  return { allowed: true };
}

/**
 * Returns true ONLY when the user explicitly requests live web/online search
 * or asks for real-time/current/fresh external information.
 */
export function hasExplicitWebIntent(question: string): boolean {
  const q = question.trim().toLowerCase();
  return /(current price|today's weather|latest\s+(?:lts\s+)?(?:version|release|news|update)|release highlights|released yesterday|breaking news|newest version|\bsearch the web\b|\bsearch online\b|\bon the web\b|\bon the internet\b|\blook up online\b|\bfrom the web\b|\btoday\b|\bweb search\b)/i.test(
    q
  );
}

/**
 * Returns true when the user references their uploaded PDFs, notes, or personal knowledge base.
 */
export function hasPersonalKnowledgeIntent(question: string): boolean {
  const q = question.trim().toLowerCase();
  return /\b(my uploaded|uploaded pdf|my pdf|my document|my documents|my note|my notes|in my |from my |using my |cite the relevant sections|this document|this pdf|knowledge base|according to my)\b/i.test(
    q
  );
}

/**
 * Deterministic shortcut check: identifies queries that can be answered or routed
 * without unnecessary LLM planning overhead (knowledge-first by default).
 */
export function checkDeterministicShortcut(
  question: string,
  hasHistory: boolean
): { shouldBypassPlanner: boolean; primaryTool?: ToolName; reason?: string } {
  const q = question.trim().toLowerCase();
  const explicitWeb = hasExplicitWebIntent(q);
  const personalKnowledge = hasPersonalKnowledgeIntent(q);
  const isComparison = /\b(compare|versus| vs\.? |difference between|trade-?offs between)\b/i.test(q);
  const isGraph = /(how is .* related to|connection between|connected to|depend on|depends on|graph of)/i.test(q);
  const isMemoryLookup = /(what did i tell you|my favorite|my preference|what is my name|what language do i prefer|my preferred)/i.test(q);
  const isMemoryMutation = /\b(remember that|forget that|update my memory|delete my memory)\b/i.test(q);
  const isDocDiscovery = /\b(what documents|what pdfs|what notes do i have|list my documents|show me my)\b/i.test(q);

  // Never short-circuit explicit memory mutations, comparisons, or doc-list queries
  if (isMemoryMutation || isComparison || isDocDiscovery) {
    return { shouldBypassPlanner: false };
  }

  // Personal knowledge questions without explicit web/graph intent ALWAYS route knowledge-first
  if (personalKnowledge && !explicitWeb && !isGraph && !isMemoryLookup) {
    return {
      shouldBypassPlanner: true,
      primaryTool: "search_knowledge",
      reason: "Personal knowledge reference routes directly to search_knowledge (knowledge-first).",
    };
  }

  // Short direct questions without conversational context can immediately execute fast path
  if (!hasHistory) {
    // Current external freshness / explicit web inquiries (only when not scoped to personal docs)
    if (explicitWeb && !personalKnowledge) {
      return {
        shouldBypassPlanner: true,
        primaryTool: "web_search",
        reason: "Explicit web or fresh external inquiry routes directly to web_search.",
      };
    }

    // Memory preference inquiries
    if (isMemoryLookup) {
      return {
        shouldBypassPlanner: true,
        primaryTool: "search_memory",
        reason: "Direct memory preference lookup bypasses planner.",
      };
    }

    // Direct relationship inquiries
    if (isGraph) {
      return {
        shouldBypassPlanner: true,
        primaryTool: "search_knowledge_graph",
        reason: "Direct knowledge graph query bypasses planner.",
      };
    }

    // Definitional and explanatory academic/conceptual questions default to knowledge-first
    if (
      /^(what|who|where|when)\s+(is|are|was|were)\s+[\w\s-]{1,60}\??$/i.test(q) ||
      (/^(explain|summarize|describe|outline|what is the time complexity of|what are the)\b/i.test(q) &&
        !explicitWeb &&
        q.length <= 180)
    ) {
      return {
        shouldBypassPlanner: true,
        primaryTool: "search_knowledge",
        reason: "Direct conceptual or explanatory question routes knowledge-first to search_knowledge.",
      };
    }
  }

  return { shouldBypassPlanner: false };
}

/**
 * Detects graph exploration loops or cycles.
 */
export function detectGraphCycle(visitedEntityIds: string[], nextEntityId: string): boolean {
  if (!nextEntityId || visitedEntityIds.length === 0) return false;
  return visitedEntityIds.includes(nextEntityId.toLowerCase().trim());
}
