/**
 * Phase 10: Performance & Context Optimization Types
 */

export interface ContextBudget {
  system: number;
  user: number;
  history: number;
  retrieval: number;
  memory: number;
  graph: number;
  web: number;
  observation: number;
  toolSchema: number;
  totalMax: number;
}

export interface ContextBreakdown {
  systemTokens: number;
  userTokens: number;
  historyTokens: number;
  retrievalTokens: number;
  memoryTokens: number;
  graphTokens: number;
  webTokens: number;
  observationTokens: number;
  toolSchemaTokens: number;
  totalInputTokens: number;
  isEstimated: boolean;
}

export type RelevanceGrade = "highly_relevant" | "relevant" | "weak" | "irrelevant";

export interface EvaluatedEvidenceItem<T = any> {
  item: T;
  relevanceGrade: RelevanceGrade;
  relevanceScore: number;
  reason: string;
  sourceIdentity: string;
}

export interface DeduplicationResult<T> {
  unique: T[];
  duplicatesRemoved: number;
  duplicateKeys: string[];
}

export interface ParallelStepExecutionResult {
  stepId: string;
  tool: string;
  success: boolean;
  observation: string;
  latencyMs: number;
  error?: string;
}

export interface TrajectoryMetrics {
  taskSuccessRate: number;
  toolSelectionAccuracy: number;
  unnecessaryToolCallRate: number;
  duplicateToolCallRate: number;
  planSuccessRate: number;
  replanRate: number;
  avgSteps: number;
  avgToolCalls: number;
  avgLlmCalls: number;
  totalTokens: number;
  latencyP50Ms: number;
  latencyP90Ms: number;
  latencyP95Ms: number;
  cancellationRate: number;
  failureRate: number;
  refusalAccuracy: number;
  groundedness: number;
  faithfulness: number;
  citationCoverage: number;
}

export interface CostBreakdown {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  taskType?: string;
  model?: string;
}

export interface LatencyBreakdown {
  planningLatencyMs?: number;
  toolLatencyMs: number;
  llmLatencyMs: number;
  evidenceEvalLatencyMs?: number;
  finalSynthesisLatencyMs?: number;
  totalLatencyMs: number;
  timeToFirstTokenMs?: number;
}

export interface PerformanceProfile {
  correlationId: string;
  taskType: string;
  promptVersion: string;
  model: string;
  contextBreakdown: ContextBreakdown;
  latency: LatencyBreakdown;
  cost: CostBreakdown;
  trajectory: {
    stepsCount: number;
    toolCallsCount: number;
    duplicateToolCallsCount: number;
    replansCount: number;
    success: boolean;
  };
}
