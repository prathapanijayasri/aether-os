import type { ToolName } from "../agentTypes.js";
import {
  ExecutionPlan,
  PlanStep,
  MAX_CONFIGURABLE_PLAN_STEPS,
  MAX_PLAN_STEPS,
  PLAN_TIMEOUT_MS,
  MAX_REPLANS,
} from "./planTypes.js";

const VALID_TOOLS: Set<ToolName> = new Set([
  "search_knowledge",
  "get_conversation_context",
  "final_answer",
  "list_knowledge_items",
  "get_knowledge_item",
  "compare_knowledge",
  "refine_search",
  "search_memory",
  "save_memory",
  "update_memory",
  "delete_memory",
  "web_search",
  "search_knowledge_graph",
]);

const FORBIDDEN_TOOL_PATTERNS = [
  /delete_database/i,
  /drop_table/i,
  /shell/i,
  /exec/i,
  /run_command/i,
  /send_email/i,
  /file_write/i,
  /sudo/i,
  /bash/i,
  /fs_/i,
];

export interface PlanValidationResult {
  valid: boolean;
  sanitizedPlan?: ExecutionPlan;
  error?: string;
}

/**
 * Validates and sanitizes an LLM-generated plan strictly against server-side constraints.
 */
export function validatePlan(
  rawPlan: any,
  goal: string,
  skillAllowedTools?: ToolName[]
): PlanValidationResult {
  if (!rawPlan || typeof rawPlan !== "object") {
    return { valid: false, error: "Plan must be a valid JSON object." };
  }

  const rawSteps = rawPlan.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return { valid: false, error: "Plan must contain a non-empty array of steps." };
  }

  if (rawSteps.length > MAX_CONFIGURABLE_PLAN_STEPS) {
    return {
      valid: false,
      error: `Plan exceeds maximum allowable steps (${rawSteps.length} > ${MAX_CONFIGURABLE_PLAN_STEPS}).`,
    };
  }

  const allowedToolsSet = skillAllowedTools
    ? new Set(skillAllowedTools)
    : VALID_TOOLS;

  const sanitizedSteps: PlanStep[] = [];

  for (let idx = 0; idx < rawSteps.length; idx++) {
    const rawStep = rawSteps[idx];
    if (!rawStep || typeof rawStep !== "object") {
      return { valid: false, error: `Step at index ${idx} is malformed.` };
    }

    const stepId = String(rawStep.id || `step_${idx + 1}`).trim();
    const objective = String(rawStep.objective || "").trim();
    if (!objective) {
      return { valid: false, error: `Step ${stepId} is missing an objective.` };
    }

    // Check for prompt injection or malicious attempts in objective
    for (const pattern of FORBIDDEN_TOOL_PATTERNS) {
      if (pattern.test(objective)) {
        return { valid: false, error: `Step ${stepId} objective contains forbidden directives.` };
      }
    }

    // Validate preferred tools
    const rawTools = Array.isArray(rawStep.preferredTools)
      ? rawStep.preferredTools
      : [rawStep.tool || "search_knowledge"];

    const validatedPreferredTools: ToolName[] = [];
    for (const t of rawTools) {
      const toolStr = String(t).trim() as ToolName;

      // Check forbidden patterns
      for (const pattern of FORBIDDEN_TOOL_PATTERNS) {
        if (pattern.test(toolStr)) {
          return { valid: false, error: `Step ${stepId} requested forbidden tool "${toolStr}".` };
        }
      }

      if (!VALID_TOOLS.has(toolStr)) {
        return { valid: false, error: `Step ${stepId} contains unknown tool "${toolStr}".` };
      }

      if (!allowedToolsSet.has(toolStr)) {
        return { valid: false, error: `Tool "${toolStr}" is not permitted for the selected skill.` };
      }

      validatedPreferredTools.push(toolStr);
    }

    if (validatedPreferredTools.length === 0) {
      validatedPreferredTools.push("search_knowledge");
    }

    // Sanitize suggestedInput (strip any userId/tenantId injection attempts)
    let sanitizedInput: any = undefined;
    if (typeof rawStep.suggestedInput === "string") {
      sanitizedInput = rawStep.suggestedInput.trim();
    } else if (rawStep.suggestedInput && typeof rawStep.suggestedInput === "object") {
      sanitizedInput = { ...rawStep.suggestedInput };
      delete sanitizedInput.userId;
      delete sanitizedInput.tenantId;
      delete sanitizedInput._id;
    }

    const validStatuses: Set<string> = new Set([
      "pending",
      "running",
      "completed",
      "failed",
      "skipped",
      "cancelled",
    ]);
    const stepStatus: any = validStatuses.has(rawStep.status)
      ? rawStep.status
      : "pending";

    sanitizedSteps.push({
      id: stepId,
      objective,
      preferredTools: validatedPreferredTools,
      suggestedInput: sanitizedInput,
      status: stepStatus,
    });
  }

  // Ensure last step synthesizes answer if not already doing so
  const lastStep = sanitizedSteps[sanitizedSteps.length - 1];
  if (!lastStep.preferredTools.includes("final_answer") && sanitizedSteps.length < MAX_PLAN_STEPS) {
    sanitizedSteps.push({
      id: `step_${sanitizedSteps.length + 1}`,
      objective: "Synthesize and verify final answer grounded in collected evidence",
      preferredTools: ["final_answer"],
      status: "pending",
    });
  }

  const sanitizedPlan: ExecutionPlan = {
    planId: String(rawPlan.planId || `plan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`),
    goal: String(rawPlan.goal || goal).trim(),
    taskType: rawPlan.taskType || "RESEARCH",
    skillId: rawPlan.skillId,
    steps: sanitizedSteps,
    status: "pending",
    maxReplans: MAX_REPLANS,
    replanCount: 0,
    startedAt: new Date(),
    timeoutMs: PLAN_TIMEOUT_MS,
  };

  return { valid: true, sanitizedPlan };
}
