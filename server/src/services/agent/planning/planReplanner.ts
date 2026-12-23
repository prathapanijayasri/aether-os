import type { ExecutionPlan, PlanStep } from "./planTypes.js";
import { MAX_REPLANS, MAX_PLAN_STEPS } from "./planTypes.js";
import { completeJson } from "../../ai/llmClient.js";
import { PROMPT_VERSIONS } from "../../ai/promptVersions.js";
import { validatePlan } from "./planValidator.js";
import { getSkill } from "../skills/skillRegistry.js";

export interface ReplanOptions {
  plan: ExecutionPlan;
  failedStepId: string;
  failureReason: string;
  collectedEvidenceCount: number;
  missingInformation?: string[];
  suggestedSearches?: string[];
  signal?: AbortSignal;
}

export interface ReplanResult {
  replanned: boolean;
  plan: ExecutionPlan;
  reason?: string;
}

/**
 * Dynamically adapts remaining steps of an execution plan when a step fails or evidence is insufficient.
 */
export async function replanExecution(options: ReplanOptions): Promise<ReplanResult> {
  const { plan, failedStepId, failureReason, missingInformation = [], suggestedSearches = [], signal } = options;

  // 1. Check replan budget
  if (plan.replanCount >= MAX_REPLANS || plan.replanCount >= plan.maxReplans) {
    return {
      replanned: false,
      plan,
      reason: `Maximum replanning budget reached (${plan.replanCount}/${MAX_REPLANS}).`,
    };
  }

  // 2. Identify completed steps vs remaining steps
  const completedSteps: PlanStep[] = [];
  let failedStepIndex = -1;

  for (let i = 0; i < plan.steps.length; i++) {
    if (plan.steps[i].id === failedStepId) {
      failedStepIndex = i;
      break;
    }
    completedSteps.push(plan.steps[i]);
  }

  if (failedStepIndex === -1) {
    return { replanned: false, plan, reason: `Failed step ${failedStepId} not found in plan.` };
  }

  const skill = plan.skillId ? getSkill(plan.skillId) : undefined;
  const allowedTools = skill ? skill.allowedTools : undefined;

  // 3. Deterministic adaptive fallback heuristic before/in lieu of LLM
  // If knowledge search was insufficient and web or graph are allowed, inject targeted alternative
  let adaptedAlternativeStep: PlanStep | null = null;
  const failedStep = plan.steps[failedStepIndex];

  if (suggestedSearches.length > 0 && failedStep.preferredTools.includes("search_knowledge")) {
    // Try refine_search or search_knowledge_graph
    const altTool = allowedTools?.includes("search_knowledge_graph")
      ? "search_knowledge_graph"
      : allowedTools?.includes("web_search")
      ? "web_search"
      : "refine_search";

    adaptedAlternativeStep = {
      id: `step_${failedStepIndex + 1}_adapted`,
      objective: `Alternative retrieval: ${suggestedSearches[0]}`,
      preferredTools: [altTool],
      suggestedInput: suggestedSearches[0],
      status: "pending",
    };
  }

  // If LLM replanner is feasible
  try {
    const prompt = `An execution plan encountered an issue:
Goal: "${plan.goal}"
Failed Step: "${failedStep.objective}" (Tool: ${failedStep.preferredTools.join(", ")})
Reason: "${failureReason}"
Missing Info: ${missingInformation.join("; ") || "None"}
Suggested Searches: ${suggestedSearches.join("; ") || "None"}

Generate 1-2 replacement steps to recover evidence. Return strict JSON only:
{
  "replacementSteps": [
    {
      "id": "step_${failedStepIndex + 1}_replan",
      "objective": "Recovery step objective",
      "preferredTools": ["search_knowledge_graph"]
    }
  ]
}`;

    const res = await completeJson<{ replacementSteps: any[] }>({
      task: "agent_replanning",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
      maxTokens: 300,
      signal,
      promptVersion: PROMPT_VERSIONS.PLAN_REPLANNER,
    });

    const candidateSteps = res.data?.replacementSteps;
    if (Array.isArray(candidateSteps) && candidateSteps.length > 0) {
      const remainingUnexecuted = plan.steps
        .slice(failedStepIndex + 1)
        .filter((s) => s.preferredTools.includes("final_answer"));

      const newSteps: PlanStep[] = [
        ...completedSteps,
        ...candidateSteps.map((cs: any, idx: number) => ({
          id: `step_${completedSteps.length + idx + 1}_replan`,
          objective: String(cs.objective || "Follow-up retrieval").trim(),
          preferredTools: Array.isArray(cs.preferredTools) ? cs.preferredTools : ["search_knowledge"],
          suggestedInput: cs.suggestedInput,
          status: "pending" as const,
        })),
        ...(remainingUnexecuted.length > 0
          ? remainingUnexecuted
          : [
              {
                id: `step_final`,
                objective: "Synthesize final answer",
                preferredTools: ["final_answer" as const],
                status: "pending" as const,
              },
            ]),
      ].slice(0, MAX_PLAN_STEPS);

      const validation = validatePlan(
        { goal: plan.goal, taskType: plan.taskType, skillId: plan.skillId, steps: newSteps },
        plan.goal,
        allowedTools
      );

      if (validation.valid && validation.sanitizedPlan) {
        validation.sanitizedPlan.replanCount = plan.replanCount + 1;
        validation.sanitizedPlan.planId = plan.planId;
        return { replanned: true, plan: validation.sanitizedPlan };
      }
    }
  } catch (err) {
    console.warn(`[PlanReplanner] LLM replan failed (${err}). Using heuristic adaptation.`);
  }

  // Fallback to deterministic heuristic adaptation
  if (adaptedAlternativeStep) {
    const finalStep = plan.steps.find((s) => s.preferredTools.includes("final_answer")) || {
      id: "step_final",
      objective: "Synthesize final answer",
      preferredTools: ["final_answer" as const],
      status: "pending" as const,
    };

    const newSteps: PlanStep[] = [
      ...completedSteps,
      adaptedAlternativeStep,
      finalStep,
    ].slice(0, MAX_PLAN_STEPS);

    const validation = validatePlan(
      { goal: plan.goal, taskType: plan.taskType, skillId: plan.skillId, steps: newSteps },
      plan.goal,
      allowedTools
    );

    if (validation.valid && validation.sanitizedPlan) {
      validation.sanitizedPlan.replanCount = plan.replanCount + 1;
      validation.sanitizedPlan.planId = plan.planId;
      return { replanned: true, plan: validation.sanitizedPlan };
    }
  }

  return { replanned: false, plan, reason: "Could not formulate valid replacement steps." };
}
