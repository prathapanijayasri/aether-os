/**
 * Phase 10: Parallel Step Execution Engine
 *
 * Identifies independent plan steps and executes them concurrently with bounded concurrency.
 *
 * Requirements:
 * - Dependent steps (e.g. graph traversal depending on entities found in search) remain strictly sequential.
 * - Bounded concurrency (maximum 3 concurrent tasks).
 * - Strict tenant isolation (all executions scoped strictly to userId).
 * - Full AbortSignal & per-batch timeout support.
 * - Partial failure isolation: failure in one task does not cancel independent sibling tasks.
 * - Telemetry tracking for parallel latency savings.
 */

import type { PlanStep } from "../planning/planTypes.js";
import type { ParallelStepExecutionResult } from "./performanceTypes.js";

export interface ParallelExecutorOptions {
  maxConcurrency?: number;
  batchTimeoutMs?: number;
  signal?: AbortSignal;
  userId: string;
}

/**
 * Determines whether two plan steps are independent and safe to run concurrently.
 */
export function areStepsIndependent(stepA: PlanStep, stepB: PlanStep): boolean {
  // final_answer must never run in parallel with retrieval steps
  if (stepA.preferredTools.includes("final_answer") || stepB.preferredTools.includes("final_answer")) {
    return false;
  }

  // If step B references step A's ID or output in its objective or input, it is dependent
  const stepBInputStr = JSON.stringify(stepB.suggestedInput || "");
  const stepBObjective = stepB.objective.toLowerCase();
  const stepAId = stepA.id.toLowerCase();

  if (stepBInputStr.toLowerCase().includes(stepAId) || stepBObjective.includes(stepAId)) {
    return false;
  }

  // Mutual search / memory / independent retrieval tools can be parallelized
  const independentTools = new Set([
    "search_knowledge",
    "search_memory",
    "web_search",
    "list_knowledge_items",
  ]);

  const toolA = stepA.preferredTools[0];
  const toolB = stepB.preferredTools[0];

  if (toolA && toolB && independentTools.has(toolA) && independentTools.has(toolB)) {
    // If they have distinct queries/objectives, they are independent
    return true;
  }

  // If one is knowledge search and the other is graph search with an explicit predefined query
  if (
    (toolA === "search_knowledge" && toolB === "search_knowledge_graph") ||
    (toolA === "search_knowledge_graph" && toolB === "search_knowledge")
  ) {
    const hasPredefinedInput = typeof stepB.suggestedInput === "string" && stepB.suggestedInput.length > 0;
    return hasPredefinedInput;
  }

  return false;
}

/**
 * Partitions a list of plan steps into sequential batches of concurrent steps.
 */
export function partitionPlanIntoBatches(steps: PlanStep[]): PlanStep[][] {
  if (steps.length <= 1) return steps.map((s) => [s]);

  const batches: PlanStep[][] = [];
  let currentBatch: PlanStep[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];

    if (currentBatch.length === 0) {
      currentBatch.push(step);
      continue;
    }

    // Check if step is independent with ALL steps in the current batch
    const canJoinCurrentBatch =
      currentBatch.length < 3 &&
      currentBatch.every((batchStep) => areStepsIndependent(batchStep, step));

    if (canJoinCurrentBatch) {
      currentBatch.push(step);
    } else {
      batches.push(currentBatch);
      currentBatch = [step];
    }
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}

/**
 * Executes a batch of independent plan steps concurrently with:
 * - Bounded concurrency (1..3)
 * - Per-step linked AbortController so timeouts & parent cancellations abort in-flight work
 * - Guaranteed clearTimeout & abort-listener cleanup (zero leaked timers)
 * - Distinct handling of cancellation, timeout, and tool failure
 */
export async function executeParallelBatch(
  batch: PlanStep[],
  executorFn: (step: PlanStep, signal: AbortSignal) => Promise<string>,
  options: ParallelExecutorOptions
): Promise<{
  results: ParallelStepExecutionResult[];
  wallClockLatencyMs: number;
  cumulativeLatencyMs: number;
  savedLatencyMs: number;
  maxObservedConcurrency: number;
}> {
  const startTime = Date.now();

  if (options.signal?.aborted) {
    const err: any = new Error("Parallel execution aborted by client");
    err.code = "CLIENT_ABORTED";
    throw err;
  }

  const timeoutMs = options.batchTimeoutMs || 30_000;
  const maxConcurrency = Math.min(Math.max(1, options.maxConcurrency || 3), 3);
  let activeCount = 0;
  let maxObservedConcurrency = 0;

  const runWithLimit = async (step: PlanStep): Promise<ParallelStepExecutionResult> => {
    while (activeCount >= maxConcurrency) {
      if (options.signal?.aborted) {
        const err: any = new Error("Parallel execution aborted by client");
        err.code = "CLIENT_ABORTED";
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    if (options.signal?.aborted) {
      const err: any = new Error("Parallel execution aborted by client");
      err.code = "CLIENT_ABORTED";
      throw err;
    }

    activeCount++;
    if (activeCount > maxObservedConcurrency) {
      maxObservedConcurrency = activeCount;
    }

    const stepStart = Date.now();
    const tool = step.preferredTools[0] || "search_knowledge";
    const stepController = new AbortController();
    let timedOut = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const onParentAbort = () => {
      stepController.abort();
    };
    if (options.signal) {
      options.signal.addEventListener("abort", onParentAbort, { once: true });
    }

    try {
      const observation = await Promise.race([
        executorFn(step, stepController.signal),
        new Promise<string>((_, reject) => {
          timerId = setTimeout(() => {
            timedOut = true;
            stepController.abort();
            const timeoutErr: any = new Error(`Step ${step.id} timed out after ${timeoutMs}ms`);
            timeoutErr.code = "STEP_TIMEOUT";
            reject(timeoutErr);
          }, timeoutMs);
        }),
      ]);

      const latencyMs = Date.now() - stepStart;
      if (stepController.signal.aborted) {
        return {
          stepId: step.id,
          tool,
          success: false,
          observation: timedOut
            ? `Step timed out after ${timeoutMs}ms`
            : "Step aborted by client",
          latencyMs,
          error: timedOut ? "STEP_TIMEOUT" : "CLIENT_ABORTED",
        };
      }

      return {
        stepId: step.id,
        tool,
        success: true,
        observation,
        latencyMs,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - stepStart;
      const isCancelled = Boolean(options.signal?.aborted && !timedOut);
      const label = timedOut
        ? `Step timed out after ${timeoutMs}ms`
        : isCancelled
          ? "Step cancelled by client"
          : `Tool execution failed: ${err?.message || "Unknown error"}`;
      return {
        stepId: step.id,
        tool,
        success: false,
        observation: label,
        latencyMs,
        error: timedOut ? "STEP_TIMEOUT" : isCancelled ? "CLIENT_ABORTED" : err?.message,
      };
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
      if (options.signal) {
        options.signal.removeEventListener("abort", onParentAbort);
      }
      activeCount--;
    }
  };

  const promises = batch.map((step) => runWithLimit(step));
  const settled = await Promise.allSettled(promises);
  const wallClockLatencyMs = Date.now() - startTime;

  const results: ParallelStepExecutionResult[] = settled.map((res, idx) => {
    if (res.status === "fulfilled") {
      return res.value;
    } else {
      const step = batch[idx];
      return {
        stepId: step.id,
        tool: step.preferredTools[0] || "unknown",
        success: false,
        observation: `Step failed: ${res.reason?.message || "Unknown error"}`,
        latencyMs: wallClockLatencyMs,
        error: res.reason?.message,
      };
    }
  });

  const cumulativeLatencyMs = results.reduce((sum, r) => sum + r.latencyMs, 0);
  const savedLatencyMs = Math.max(0, cumulativeLatencyMs - wallClockLatencyMs);

  return {
    results,
    wallClockLatencyMs,
    cumulativeLatencyMs,
    savedLatencyMs,
    maxObservedConcurrency,
  };
}
