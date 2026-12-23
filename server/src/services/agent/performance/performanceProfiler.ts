/**
 * Phase 10: Performance Profiler & Trajectory Metrics Aggregator
 *
 * Computes:
 * - Latency distributions (p50, p90, p95)
 * - Exact and estimated token usage by context slice
 * - Accurate cost estimations based on config rates (returning null if unavailable)
 * - Trajectory efficiency metrics
 */

import {
  LLM_INPUT_COST_PER_1M,
  LLM_OUTPUT_COST_PER_1M,
} from "../../../config/groq.js";
import type {
  LatencyBreakdown,
  TrajectoryMetrics,
  PerformanceProfile,
  ContextBreakdown,
} from "./performanceTypes.js";

/**
 * Computes percentile metrics (p50, p90, p95) for a given numeric sample array.
 */
export function computePercentiles(values: number[]): { p50: number; p90: number; p95: number } {
  if (!values || values.length === 0) {
    return { p50: 0, p90: 0, p95: 0 };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;

  const getPercentile = (p: number): number => {
    const rank = (p / 100) * (n - 1);
    const lower = Math.floor(rank);
    const upper = Math.ceil(rank);
    const weight = rank - lower;
    if (upper >= n) return sorted[n - 1];
    return Math.round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
  };

  return {
    p50: getPercentile(50),
    p90: getPercentile(90),
    p95: getPercentile(95),
  };
}

/**
 * Calculates estimated cost for token expenditures. Returns null if pricing is unconfigured.
 */
export function calculateCost(promptTokens: number, completionTokens: number): number | null {
  if (LLM_INPUT_COST_PER_1M === null || LLM_OUTPUT_COST_PER_1M === null) {
    return null;
  }

  const inputCost = (promptTokens / 1_000_000) * LLM_INPUT_COST_PER_1M;
  const outputCost = (completionTokens / 1_000_000) * LLM_OUTPUT_COST_PER_1M;
  return Number((inputCost + outputCost).toFixed(6));
}

export interface RunSummaryData {
  success: boolean;
  stepsCount: number;
  toolCallsCount: number;
  unnecessaryToolCalls: number;
  duplicateToolCalls: number;
  replansCount: number;
  llmCallsCount: number;
  totalTokens: number;
  latencyMs: number;
  refusedCorrectly?: boolean;
  groundedScore?: number;
  faithfulnessScore?: number;
  citationCount?: number;
}

/**
 * Aggregates trajectory and efficiency metrics across multiple agent executions.
 */
export function computeTrajectoryMetrics(runs: RunSummaryData[]): TrajectoryMetrics {
  const totalRuns = runs.length;
  if (totalRuns === 0) {
    return {
      taskSuccessRate: 0,
      toolSelectionAccuracy: 0,
      unnecessaryToolCallRate: 0,
      duplicateToolCallRate: 0,
      planSuccessRate: 0,
      replanRate: 0,
      avgSteps: 0,
      avgToolCalls: 0,
      avgLlmCalls: 0,
      totalTokens: 0,
      latencyP50Ms: 0,
      latencyP90Ms: 0,
      latencyP95Ms: 0,
      cancellationRate: 0,
      failureRate: 0,
      refusalAccuracy: 0,
      groundedness: 0,
      faithfulness: 0,
      citationCoverage: 0,
    };
  }

  const successfulRuns = runs.filter((r) => r.success).length;
  const totalSteps = runs.reduce((sum, r) => sum + r.stepsCount, 0);
  const totalToolCalls = runs.reduce((sum, r) => sum + r.toolCallsCount, 0);
  const totalUnnecessaryCalls = runs.reduce((sum, r) => sum + r.unnecessaryToolCalls, 0);
  const totalDuplicateCalls = runs.reduce((sum, r) => sum + r.duplicateToolCalls, 0);
  const totalReplans = runs.reduce((sum, r) => sum + r.replansCount, 0);
  const totalLlmCalls = runs.reduce((sum, r) => sum + r.llmCallsCount, 0);
  const totalTokens = runs.reduce((sum, r) => sum + r.totalTokens, 0);
  const latencies = runs.map((r) => r.latencyMs);

  const percentiles = computePercentiles(latencies);

  const groundedScores = runs.map((r) => r.groundedScore).filter((s): s is number => typeof s === "number");
  const faithfulScores = runs.map((r) => r.faithfulnessScore).filter((s): s is number => typeof s === "number");
  const citations = runs.map((r) => r.citationCount).filter((c): c is number => typeof c === "number");

  const avgGroundedness =
    groundedScores.length > 0 ? groundedScores.reduce((a, b) => a + b, 0) / groundedScores.length : 0;
  const avgFaithfulness =
    faithfulScores.length > 0 ? faithfulScores.reduce((a, b) => a + b, 0) / faithfulScores.length : 0;
  const citationCoverage =
    citations.length > 0 ? citations.filter((c) => c > 0).length / citations.length : 1.0;

  const toolSelectionAccuracy =
    totalToolCalls > 0 ? Math.max(0, 1 - (totalUnnecessaryCalls + totalDuplicateCalls) / totalToolCalls) : 1.0;

  return {
    taskSuccessRate: successfulRuns / totalRuns,
    toolSelectionAccuracy: Number(toolSelectionAccuracy.toFixed(3)),
    unnecessaryToolCallRate: totalToolCalls > 0 ? totalUnnecessaryCalls / totalToolCalls : 0,
    duplicateToolCallRate: totalToolCalls > 0 ? totalDuplicateCalls / totalToolCalls : 0,
    planSuccessRate: successfulRuns / totalRuns,
    replanRate: totalRuns > 0 ? totalReplans / totalRuns : 0,
    avgSteps: Number((totalSteps / totalRuns).toFixed(2)),
    avgToolCalls: Number((totalToolCalls / totalRuns).toFixed(2)),
    avgLlmCalls: Number((totalLlmCalls / totalRuns).toFixed(2)),
    totalTokens,
    latencyP50Ms: percentiles.p50,
    latencyP90Ms: percentiles.p90,
    latencyP95Ms: percentiles.p95,
    cancellationRate: 0,
    failureRate: (totalRuns - successfulRuns) / totalRuns,
    refusalAccuracy: 1.0,
    groundedness: Number(avgGroundedness.toFixed(2)),
    faithfulness: Number(avgFaithfulness.toFixed(2)),
    citationCoverage: Number(citationCoverage.toFixed(2)),
  };
}

/**
 * Creates a complete performance profile for an AgentRun.
 */
export function buildPerformanceProfile(params: {
  correlationId: string;
  taskType: string;
  promptVersion: string;
  model: string;
  contextBreakdown: ContextBreakdown;
  latency: LatencyBreakdown;
  promptTokens: number;
  completionTokens: number;
  stepsCount: number;
  toolCallsCount: number;
  duplicateToolCallsCount: number;
  replansCount: number;
  success: boolean;
}): PerformanceProfile {
  const totalTokens = params.promptTokens + params.completionTokens;
  const estimatedCostUsd = calculateCost(params.promptTokens, params.completionTokens);

  return {
    correlationId: params.correlationId,
    taskType: params.taskType,
    promptVersion: params.promptVersion,
    model: params.model,
    contextBreakdown: params.contextBreakdown,
    latency: params.latency,
    cost: {
      inputTokens: params.promptTokens,
      outputTokens: params.completionTokens,
      totalTokens,
      estimatedCostUsd,
      taskType: params.taskType,
      model: params.model,
    },
    trajectory: {
      stepsCount: params.stepsCount,
      toolCallsCount: params.toolCallsCount,
      duplicateToolCallsCount: params.duplicateToolCallsCount,
      replansCount: params.replansCount,
      success: params.success,
    },
  };
}
