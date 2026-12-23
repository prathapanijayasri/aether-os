/**
 * Phase 10: Context Budget System
 *
 * Enforces explicit, task-specific token budgets across all prompt components:
 * system, user, history, retrieval, memory, graph, web, observations, and tool schemas.
 *
 * Prevents bloated prompts, respects Groq model context windows, and reduces token cost and TTFT.
 */

import type { ContextBudget, ContextBreakdown } from "./performanceTypes.js";

/**
 * Fast, conservative token estimation heuristic:
 * ~4 characters per token for standard English text, with overhead adjustment for special tokens/delimiters.
 */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  const length = text.length;
  if (length === 0) return 0;

  // Code snippets, URLs, delimiters, and JSON have higher token densities
  const specialCharsMatch = text.match(/[{}\[\]:,"'\/\\_<>=-]/g);
  const specialCharsCount = specialCharsMatch ? specialCharsMatch.length : 0;
  const baseTokens = Math.ceil(length / 3.8);
  const punctuationAdjustment = Math.ceil(specialCharsCount * 0.25);

  return baseTokens + punctuationAdjustment;
}

/**
 * Safely truncates a text string to fit within a given token budget.
 * Preserves sentence and line boundaries whenever possible.
 */
export function truncateToBudget(text: string, maxTokens: number, suffix = "... [truncated to fit context budget]"): string {
  if (!text || maxTokens <= 0) return "";
  const currentTokens = estimateTokens(text);
  if (currentTokens <= maxTokens) return text;

  const suffixTokens = estimateTokens(suffix);
  const contentBudget = Math.max(5, maxTokens - suffixTokens);
  const maxChars = Math.max(15, Math.floor(contentBudget * 3.5));
  if (text.length <= maxChars) return text;

  let truncated = text.slice(0, maxChars);
  // Try to cleanly break at the last newline or period
  const lastNewline = truncated.lastIndexOf("\n");
  const lastPeriod = truncated.lastIndexOf(". ");

  const breakPoint = Math.max(lastNewline, lastPeriod);
  if (breakPoint > maxChars * 0.7) {
    truncated = truncated.slice(0, breakPoint);
  }

  return `${truncated}\n${suffix}`;
}

/**
 * Authoritative task-specific context budgets derived from Groq model target bounds.
 */
const TASK_BUDGETS: Record<string, ContextBudget> = {
  SIMPLE_QA: {
    system: 350,
    user: 200,
    history: 300,
    retrieval: 1200,
    memory: 400,
    graph: 0,
    web: 0,
    observation: 200,
    toolSchema: 0,
    totalMax: 2650,
  },
  SINGLE_DOCUMENT: {
    system: 350,
    user: 200,
    history: 300,
    retrieval: 1600,
    memory: 200,
    graph: 0,
    web: 0,
    observation: 200,
    toolSchema: 0,
    totalMax: 2850,
  },
  COMPARISON: {
    system: 400,
    user: 250,
    history: 300,
    retrieval: 1800,
    memory: 300,
    graph: 600,
    web: 400,
    observation: 400,
    toolSchema: 0,
    totalMax: 4450,
  },
  MULTI_HOP: {
    system: 400,
    user: 250,
    history: 300,
    retrieval: 1200,
    memory: 300,
    graph: 1400,
    web: 300,
    observation: 400,
    toolSchema: 0,
    totalMax: 4550,
  },
  RESEARCH: {
    system: 450,
    user: 250,
    history: 400,
    retrieval: 1600,
    memory: 300,
    graph: 600,
    web: 800,
    observation: 500,
    toolSchema: 0,
    totalMax: 4900,
  },
  ANALYSIS: {
    system: 400,
    user: 250,
    history: 400,
    retrieval: 1600,
    memory: 300,
    graph: 600,
    web: 400,
    observation: 400,
    toolSchema: 0,
    totalMax: 4350,
  },
  MEMORY_TASK: {
    system: 350,
    user: 200,
    history: 300,
    retrieval: 400,
    memory: 1400,
    graph: 0,
    web: 0,
    observation: 200,
    toolSchema: 0,
    totalMax: 2850,
  },
  GRAPH_TASK: {
    system: 350,
    user: 200,
    history: 300,
    retrieval: 800,
    memory: 200,
    graph: 1500,
    web: 0,
    observation: 300,
    toolSchema: 0,
    totalMax: 3650,
  },
  AGENT_DECISION: {
    system: 450,
    user: 250,
    history: 400,
    retrieval: 800,
    memory: 400,
    graph: 400,
    web: 400,
    observation: 600,
    toolSchema: 600,
    totalMax: 4300,
  },
  DEFAULT: {
    system: 400,
    user: 250,
    history: 400,
    retrieval: 1400,
    memory: 400,
    graph: 500,
    web: 500,
    observation: 400,
    toolSchema: 0,
    totalMax: 4250,
  },
};

/**
 * Returns the context budget for a given task type.
 */
export function getContextBudget(taskType?: string): ContextBudget {
  if (!taskType) return TASK_BUDGETS.DEFAULT;
  const upper = taskType.toUpperCase().trim();
  return TASK_BUDGETS[upper] || TASK_BUDGETS.DEFAULT;
}

/**
 * Calculates token breakdown across all segments of a prompt.
 */
export function calculateContextBreakdown(segments: {
  system?: string;
  user?: string;
  history?: string;
  retrieval?: string;
  memory?: string;
  graph?: string;
  web?: string;
  observation?: string;
  toolSchema?: string;
}): ContextBreakdown {
  const systemTokens = estimateTokens(segments.system);
  const userTokens = estimateTokens(segments.user);
  const historyTokens = estimateTokens(segments.history);
  const retrievalTokens = estimateTokens(segments.retrieval);
  const memoryTokens = estimateTokens(segments.memory);
  const graphTokens = estimateTokens(segments.graph);
  const webTokens = estimateTokens(segments.web);
  const observationTokens = estimateTokens(segments.observation);
  const toolSchemaTokens = estimateTokens(segments.toolSchema);

  const totalInputTokens =
    systemTokens +
    userTokens +
    historyTokens +
    retrievalTokens +
    memoryTokens +
    graphTokens +
    webTokens +
    observationTokens +
    toolSchemaTokens;

  return {
    systemTokens,
    userTokens,
    historyTokens,
    retrievalTokens,
    memoryTokens,
    graphTokens,
    webTokens,
    observationTokens,
    toolSchemaTokens,
    totalInputTokens,
    isEstimated: true,
  };
}
