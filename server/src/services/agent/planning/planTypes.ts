import type { ToolName } from "../agentTypes.js";

export type TaskClass =
  | "SIMPLE_QA"
  | "FOLLOW_UP"
  | "SINGLE_DOCUMENT"
  | "COMPARISON"
  | "MULTI_HOP"
  | "RESEARCH"
  | "ANALYSIS"
  | "PLANNING"
  | "STUDY"
  | "SYNTHESIS";

export type PlanStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "cancelled";

export type PlanStepStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "cancelled";

export interface PlanStep {
  id: string;
  objective: string;
  preferredTools: ToolName[];
  fallbackTools?: ToolName[];
  suggestedInput?: string | Record<string, any>;
  status: PlanStepStatus;
  resultSummary?: string;
  startTime?: Date;
  endTime?: Date;
  error?: string;
}

export interface ExecutionPlan {
  planId: string;
  goal: string;
  taskType: TaskClass;
  skillId?: string;
  steps: PlanStep[];
  status: PlanStatus;
  maxReplans: number;
  replanCount: number;
  startedAt: Date;
  completedAt?: Date;
  timeoutMs: number;
}

export const MAX_PLAN_STEPS = 6;
export const MAX_CONFIGURABLE_PLAN_STEPS = 8;
export const MAX_REPLANS = 2;
export const PLAN_TIMEOUT_MS = 60_000;
