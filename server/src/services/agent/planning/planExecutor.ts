import type {
  AgentOrchestratorParams,
  AgentResponse,
  AgentSource,
  AgentState,
  AgentTelemetry,
  AgentStep,
  ToolName,
} from "../agentTypes.js";
import type { ExecutionPlan } from "./planTypes.js";
import { replanExecution } from "./planReplanner.js";
import { evaluateEvidence } from "../evidenceEvaluator.js";
import {
  executeSearchKnowledge,
  executeListKnowledgeItems,
  executeGetKnowledgeItem,
  executeCompareKnowledge,
  executeRefineSearch,
  executeSearchMemory,
  executeWebSearch,
  executeSearchKnowledgeGraph,
  executeFinalAnswer,
} from "../agentTools.js";
import { recordPlanEvent } from "./planTelemetry.js";
import {
  partitionPlanIntoBatches,
  executeParallelBatch,
} from "../performance/parallelExecutor.js";
import { compressObservationDeterministic } from "../performance/observationCompressor.js";
import { validateToolBudget, validateReplanBudget } from "../performance/toolRouter.js";
import { sanitizeCitationUrl } from "../../../utils/promptSafety.js";

export interface PlanExecutorResult {
  response: AgentResponse;
  plan: ExecutionPlan;
  stepsCompleted: number;
  stepsFailed: number;
}

function getToolOperationalStatus(tool: ToolName): string {
  if (tool === "search_knowledge") return "Searching personal knowledge...";
  if (tool === "search_knowledge_graph") return "Exploring knowledge relationships...";
  if (tool === "search_memory") return "Checking relevant memory...";
  if (tool === "web_search") return "Searching current web information...";
  if (tool === "list_knowledge_items" || tool === "get_knowledge_item") return "Searching personal knowledge...";
  if (tool === "compare_knowledge") return "Evaluating evidence...";
  if (tool === "final_answer") return "Preparing final answer...";
  return "Executing task step...";
}

async function executePlanStepTool(
  step: ExecutionPlan["steps"][0],
  state: AgentState,
  params: AgentOrchestratorParams,
  executedQueries: Set<string>,
  signal?: AbortSignal
): Promise<string> {
  const tool: ToolName = step.preferredTools[0] || "search_knowledge";

  if (tool === "search_knowledge") {
    let query = typeof step.suggestedInput === "string" ? step.suggestedInput : state.originalQuestion;
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "search_knowledge",
      sanitizedInput: query,
    });

    executedQueries.add(query.toLowerCase().trim());
    const obs = await executeSearchKnowledge(query, state, step.objective);

    params.onProgress?.({
      type: "agent_tool_result",
      tool: "search_knowledge",
      resultCount: state.collectedEvidence.length,
    });
    params.onProgress?.({
      type: "agent_evidence",
      count: state.collectedEvidence.length,
      itemIds: Array.from(new Set(state.collectedEvidence.map((e) => e.itemId).filter(Boolean))) as string[],
    });
    return obs;
  } else if (tool === "search_knowledge_graph") {
    let graphInput = step.suggestedInput || state.originalQuestion;
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "search_knowledge_graph",
      sanitizedInput: typeof graphInput === "string" ? graphInput : JSON.stringify(graphInput),
    });

    const obs = await executeSearchKnowledgeGraph(graphInput as any, state, step.objective);

    params.onProgress?.({
      type: "agent_tool_result",
      tool: "search_knowledge_graph",
      resultCount: state.collectedGraphEvidence?.length || 0,
    });
    return obs;
  } else if (tool === "search_memory") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "search_memory",
      sanitizedInput: typeof step.suggestedInput === "string" ? step.suggestedInput : state.originalQuestion,
    });

    const obs = await executeSearchMemory((step.suggestedInput as any) || state.originalQuestion, state, step.objective);

    params.onProgress?.({
      type: "agent_tool_result",
      tool: "search_memory",
      resultCount: state.collectedMemories?.length || 0,
    });
    return obs;
  } else if (tool === "web_search") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "web_search",
      sanitizedInput: typeof step.suggestedInput === "string" ? step.suggestedInput : state.originalQuestion,
    });

    const obs = await executeWebSearch((step.suggestedInput as any) || state.originalQuestion, state, step.objective, signal);

    params.onProgress?.({
      type: "agent_tool_result",
      tool: "web_search",
      resultCount: state.collectedWebEvidence?.length || 0,
    });
    return obs;
  } else if (tool === "list_knowledge_items") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "list_knowledge_items",
    });
    return await executeListKnowledgeItems(step.suggestedInput as any, state, step.objective);
  } else if (tool === "get_knowledge_item") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "get_knowledge_item",
    });
    return await executeGetKnowledgeItem(step.suggestedInput as any, state, step.objective);
  } else if (tool === "compare_knowledge") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "compare_knowledge",
    });
    return await executeCompareKnowledge(step.suggestedInput as any, state, step.objective);
  } else if (tool === "refine_search") {
    params.onProgress?.({
      type: "agent_tool_start",
      tool: "refine_search",
    });
    return await executeRefineSearch(step.suggestedInput as any, state, step.objective);
  }

  return `Unsupported tool: ${tool}`;
}

/**
 * Executes a validated execution plan with bounded parallel execution for independent steps,
 * server-authoritative tool budgets, bounded replanning, strict trust boundaries, and verification.
 */
export async function executePlan(
  plan: ExecutionPlan,
  params: AgentOrchestratorParams,
  initialTelemetry?: AgentTelemetry
): Promise<PlanExecutorResult> {
  const telemetry: AgentTelemetry = initialTelemetry || {
    decisionCalls: 0,
    evaluatorCalls: 0,
    finalAnswerCalls: 0,
    totalLlmCalls: 0,
    totalLatencyMs: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: null,
    budgetRejections: 0,
    parallelStepLatencySavedMs: 0,
  };

  const state: AgentState = {
    userId: params.userId,
    itemId: params.itemId,
    collectionId: params.collectionId,
    originalQuestion: params.question,
    conversationContext: params.history || [],
    toolCalls: [],
    observations: [],
    collectedEvidence: [],
    collectedMemories: [],
    collectedWebEvidence: [],
    collectedGraphEvidence: [],
    iterationCount: 0,
    steps: [],
    isComplete: false,
    telemetry,
  };

  plan.status = "running";
  plan.startedAt = new Date();

  let stepsCompleted = 0;
  let stepsFailed = 0;
  const executedQueries = new Set<string>();

  // Linked AbortController so plan timeout actually cancels in-flight tool & LLM calls
  const timeoutMs = plan.timeoutMs || 60_000;
  const planAbortController = new AbortController();
  let planTimedOut = false;

  const onParentAbort = () => {
    planAbortController.abort();
  };
  if (params.signal) {
    if (params.signal.aborted) {
      planAbortController.abort();
    } else {
      params.signal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    if (plan.status === "running") {
      planTimedOut = true;
      plan.status = "failed";
      planAbortController.abort();
      console.warn(`[PlanExecutor] Plan ${plan.planId} exceeded timeout budget (${timeoutMs}ms).`);
    }
  }, timeoutMs);

  try {
    let currentStepIndex = 0;

    while (currentStepIndex < plan.steps.length) {
      if (planAbortController.signal.aborted) {
        if (planTimedOut) {
          const timeoutErr: any = new Error(`Plan execution timed out after ${timeoutMs}ms`);
          timeoutErr.code = "PLAN_TIMEOUT";
          throw timeoutErr;
        }
        plan.status = "cancelled";
        const abortErr: any = new Error("Plan execution aborted by client");
        abortErr.code = "CLIENT_ABORTED";
        throw abortErr;
      }

      // Check remaining steps and partition into batches of independent steps
      const remainingSteps = plan.steps.slice(currentStepIndex);
      const batches = partitionPlanIntoBatches(remainingSteps);
      const currentBatch = batches[0] || [plan.steps[currentStepIndex]];

      const isParallelBatch =
        currentBatch.length > 1 &&
        !currentBatch.some((s) => s.preferredTools.includes("final_answer"));

      if (isParallelBatch) {
        console.log(
          `[PlanExecutor:Parallel] Executing batch of ${currentBatch.length} independent steps: [${currentBatch.map((s) => s.id).join(", ")}]`
        );

        // Tool budget checks for the batch
        const allowedBatchSteps: typeof currentBatch = [];
        let budgetBlocked = false;

        for (const bStep of currentBatch) {
          const tool: ToolName = bStep.preferredTools[0] || "search_knowledge";
          const perToolCounts: Partial<Record<ToolName, number>> = {};
          for (const tc of state.toolCalls) {
            perToolCounts[tc.tool as ToolName] = (perToolCounts[tc.tool as ToolName] || 0) + 1;
          }

          const budgetCheck = validateToolBudget(plan.taskType, state.toolCalls.length, tool, perToolCounts);
          if (!budgetCheck.allowed) {
            console.warn(`[PlanExecutor:Budget] Step "${bStep.id}" rejected: ${budgetCheck.reason}`);
            telemetry.budgetRejections = (telemetry.budgetRejections || 0) + 1;
            bStep.status = "failed";
            // @ts-ignore
            bStep.observation = `Tool execution blocked by server tool budget: ${budgetCheck.reason}`;
            bStep.endTime = new Date();
            budgetBlocked = true;
            break;
          } else {
            allowedBatchSteps.push(bStep);
          }
        }

        if (budgetBlocked && allowedBatchSteps.length === 0) {
          console.warn(`[PlanExecutor:Budget] Tool budget reached for parallel batch. Forcing final answer.`);
          break;
        }

        for (const bStep of allowedBatchSteps) {
          bStep.status = "running";
          bStep.startTime = new Date();
          state.iterationCount += 1;
          const bTool = bStep.preferredTools[0] || "search_knowledge";
          params.onProgress?.({
            type: "agent_step",
            iteration: state.iterationCount,
            status: getToolOperationalStatus(bTool),
            tool: bTool,
          });
        }

        const stepsBeforeBatch = state.steps.length;
        const batchResult = await executeParallelBatch(
          allowedBatchSteps,
          async (bStep, stepSignal) => {
            return await executePlanStepTool(bStep, state, params, executedQueries, stepSignal);
          },
          {
            maxConcurrency: 3,
            batchTimeoutMs: 30_000,
            signal: planAbortController.signal,
            userId: state.userId,
          }
        );

        // Guard against mutating finalized state if plan timed out or was cancelled mid-batch
        if (plan.status !== "running") {
          break;
        }

        telemetry.parallelStepLatencySavedMs =
          (telemetry.parallelStepLatencySavedMs || 0) + batchResult.savedLatencyMs;

        const toolAlreadyRecordedSteps = state.steps.length > stepsBeforeBatch;

        for (const res of batchResult.results) {
          const matchingStep = allowedBatchSteps.find((s) => s.id === res.stepId);
          if (matchingStep) {
            matchingStep.endTime = new Date();
            matchingStep.resultSummary = res.observation.slice(0, 200);
            const compressed = compressObservationDeterministic(res.observation);
            // @ts-ignore
            matchingStep.observation = compressed;
            state.observations.push(compressed);

            // Prevent duplicate step records when individual tools already pushed to state.steps
            if (!toolAlreadyRecordedSteps) {
              const bTool = matchingStep.preferredTools[0] || "search_knowledge";
              state.steps.push({
                stepIndex: state.iterationCount,
                tool: bTool,
                query: typeof matchingStep.suggestedInput === "string" ? matchingStep.suggestedInput : undefined,
                thought: matchingStep.objective,
                resultSummary: matchingStep.resultSummary,
              });
            }

            if (res.success) {
              matchingStep.status = "completed";
              stepsCompleted += 1;
            } else {
              matchingStep.status = "failed";
              matchingStep.error = res.observation;
              stepsFailed += 1;
            }
          }
        }

        currentStepIndex += currentBatch.length;
        continue;
      }

      // Single step sequential execution
      const step = plan.steps[currentStepIndex];
      step.status = "running";
      step.startTime = new Date();
      state.iterationCount += 1;

      // Select primary tool from step's preferred tools
      const tool: ToolName = step.preferredTools[0] || "search_knowledge";

      // Server-authoritative tool budget validation
      const perToolCounts: Partial<Record<ToolName, number>> = {};
      for (const tc of state.toolCalls) {
        perToolCounts[tc.tool as ToolName] = (perToolCounts[tc.tool as ToolName] || 0) + 1;
      }
      const budgetCheck = validateToolBudget(plan.taskType, state.toolCalls.length, tool, perToolCounts);
      if (!budgetCheck.allowed) {
        console.warn(`[PlanExecutor:Budget] Step "${step.id}" rejected: ${budgetCheck.reason}`);
        telemetry.budgetRejections = (telemetry.budgetRejections || 0) + 1;
        step.status = "failed";
        // @ts-ignore
        step.observation = `Tool execution blocked by server tool budget: ${budgetCheck.reason}`;
        step.endTime = new Date();
        stepsFailed += 1;

        if (tool !== "final_answer") {
          // Force transition to final answer
          break;
        }
      }

      // 1. Operational status mapping for SSE
      params.onProgress?.({
        type: "agent_step",
        iteration: state.iterationCount,
        status: getToolOperationalStatus(tool),
        tool,
      });

      // 2. Execute selected tool
      let observation = "";
      let toolSuccess = true;
      const stepsBeforeStep = state.steps.length;
      const obsBeforeStep = state.observations.length;

      try {
        if (tool === "final_answer") {
          // Pre-final verification only if evidence has not already been evaluated in this run
          if (state.collectedEvidence.length > 0 && !state.lastEvaluation) {
            params.onProgress?.({
              type: "agent_step",
              iteration: state.iterationCount,
              status: "Verifying findings...",
              tool: "evaluate_evidence",
            });
            const evalStart = Date.now();
            const evaluation = await evaluateEvidence(
              state.originalQuestion,
              state.collectedEvidence,
              state.conversationContext,
              (resp) => {
                if (state.telemetry) {
                  state.telemetry.evaluatorCalls += 1;
                  state.telemetry.totalLlmCalls += 1;
                  state.telemetry.totalLatencyMs += resp.latencyMs;
                  state.telemetry.totalPromptTokens += resp.usage.promptTokens;
                  state.telemetry.totalCompletionTokens += resp.usage.completionTokens;
                  state.telemetry.totalTokens += resp.usage.totalTokens;
                }
              },
              planAbortController.signal
            );
            if (state.telemetry) {
              state.telemetry.evaluationLatencyMs = (state.telemetry.evaluationLatencyMs || 0) + (Date.now() - evalStart);
            }
            state.lastEvaluation = evaluation;
            params.onProgress?.({
              type: "agent_evaluation",
              quality: evaluation.evidenceQuality,
              sufficient: evaluation.sufficient,
              confidence: evaluation.confidence,
            });
          }

          params.onProgress?.({
            type: "agent_final_start",
            status: "Synthesizing final response from knowledge base...",
          });

          observation = await executeFinalAnswer(
            state,
            "Executing planned final answer synthesis",
            (token) => {
              params.onProgress?.({ type: "agent_final_token", token });
            },
            planAbortController.signal
          );
          state.isComplete = true;
        } else {
          observation = await executePlanStepTool(step, state, params, executedQueries, planAbortController.signal);
        }
      } catch (toolErr: any) {
        if (planAbortController.signal.aborted || tool === "final_answer") throw toolErr;
        console.warn(`[PlanExecutor] Tool ${tool} failed on step ${step.id}:`, toolErr?.name || "ToolError");
        observation = `Tool error: ${toolErr?.message || "Unknown error"}`;
        toolSuccess = false;
      }

      if (plan.status !== "running") {
        break;
      }

      if (state.observations.length === obsBeforeStep) {
        state.observations.push(compressObservationDeterministic(observation));
      }
      step.endTime = new Date();
      step.resultSummary = observation.slice(0, 200);

      if (state.steps.length === stepsBeforeStep) {
        const agentStep: AgentStep = {
          stepIndex: state.iterationCount,
          tool,
          query: typeof step.suggestedInput === "string" ? step.suggestedInput : undefined,
          thought: step.objective,
          resultSummary: step.resultSummary,
        };
        state.steps.push(agentStep);
      }

      if (toolSuccess) {
        step.status = "completed";
        stepsCompleted += 1;
      } else {
        step.status = "failed";
        step.error = observation;
        stepsFailed += 1;
      }

      // 3. Replanning Check on Missing Evidence or Step Failure
      const isLastStep = currentStepIndex >= plan.steps.length - 1 || tool === "final_answer";
      if (!isLastStep && (!toolSuccess || (tool === "search_knowledge" && state.collectedEvidence.length === 0))) {
        const replanCheck = validateReplanBudget(plan.taskType, plan.replanCount, state.toolCalls.length);
        if (replanCheck.allowed && plan.replanCount < plan.maxReplans) {
          params.onProgress?.({
            type: "agent_step",
            iteration: state.iterationCount,
            status: "Replanning based on missing evidence...",
            tool: "planner",
          });

          const replanRes = await replanExecution({
            plan,
            failedStepId: step.id,
            failureReason: observation || "Insufficient evidence",
            collectedEvidenceCount: state.collectedEvidence.length,
            missingInformation: state.lastEvaluation?.missingInformation,
            suggestedSearches: state.lastEvaluation?.suggestedSearches,
            signal: params.signal,
          });

          if (replanRes.replanned) {
            plan = replanRes.plan;
            console.log(`[PlanExecutor] Plan dynamically adapted. New step count: ${plan.steps.length}`);
          }
        } else {
          console.warn(`[PlanExecutor:Replan] Replanning blocked: ${replanCheck.reason || "replan count exceeded"}`);
        }
      }

      if (state.isComplete) {
        break;
      }

      currentStepIndex += 1;
    }

    // Ensure final answer was executed
    if (!state.isComplete) {
      params.onProgress?.({
        type: "agent_final_start",
        status: "Synthesizing final response from knowledge base...",
      });
      await executeFinalAnswer(
        state,
        "Concluding plan execution",
        (token) => {
          params.onProgress?.({ type: "agent_final_token", token });
        },
        params.signal
      );
      state.isComplete = true;
    }

    plan.status = "completed";
    plan.completedAt = new Date();

    recordPlanEvent("PLAN_EXECUTION_COMPLETE", {
      correlationId: `corr_${Date.now()}`,
      planId: plan.planId,
      taskType: plan.taskType,
      skillId: plan.skillId,
      stepCount: stepsCompleted,
      replans: plan.replanCount,
      completionStatus: "completed",
    });

    const sources: AgentSource[] = (state.collectedEvidence || []).map((e) => ({
      itemId: e.itemId,
      chunkId: e.chunkId,
      title: e.title || (e.type === "web" ? "Web Source" : "Knowledge Document"),
      text: e.text,
      url: sanitizeCitationUrl(e.url),
      type: e.type || "knowledge",
      domain: e.domain,
      score: e.score,
    }));

    // Append graph sources if present
    if (state.collectedGraphEvidence) {
      for (const g of state.collectedGraphEvidence) {
        sources.push({
          title: `Knowledge Graph: ${g.query}`,
          text: g.summary,
          type: "graph",
          score: 1.0,
        });
      }
    }

    // Append memory sources if present
    if (state.collectedMemories) {
      for (const m of state.collectedMemories) {
        sources.push({
          itemId: m.memoryId,
          title: `Personal Memory (${m.type})`,
          text: m.content,
          type: "memory",
          score: m.confidence || 0.9,
        });
      }
    }

    // Append web sources if present
    if (state.collectedWebEvidence) {
      for (const w of state.collectedWebEvidence) {
        sources.push({
          title: w.title,
          text: w.snippet,
          url: w.url,
          domain: w.sourceDomain,
          publishedAt: w.publishedAt,
          type: "web",
          score: w.relevance || 0.8,
        });
      }
    }

    const finalAnswerText = (state.finalAnswer || "").trim();
    if (!finalAnswerText) {
      const emptyErr: any = new Error("Final answer synthesis returned an empty response.");
      emptyErr.code = "PROVIDER_STREAM_ERROR";
      throw emptyErr;
    }

    const response: AgentResponse = {
      answer: finalAnswerText,
      steps: state.steps,
      sources,
      telemetry: state.telemetry,
    };

    return {
      response,
      plan,
      stepsCompleted,
      stepsFailed,
    };
  } catch (err: any) {
    if (params.signal?.aborted || err.code === "CLIENT_ABORTED") {
      plan.status = "cancelled";
    } else {
      plan.status = "failed";
    }
    plan.completedAt = new Date();

    recordPlanEvent("PLAN_EXECUTION_FAILED", {
      correlationId: `corr_${Date.now()}`,
      planId: plan.planId,
      taskType: plan.taskType,
      skillId: plan.skillId,
      stepCount: stepsCompleted,
      replans: plan.replanCount,
      completionStatus: plan.status,
      failureCode: err.code || "PLAN_EXECUTION_ERROR",
    });
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (params.signal) {
      params.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
