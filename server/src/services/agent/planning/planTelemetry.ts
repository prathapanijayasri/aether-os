import { logAIEvent } from "../../../utils/aiLogger.js";

export interface PlanTelemetryData {
  correlationId: string;
  agentRunId?: string;
  planId: string;
  taskType: string;
  skillId?: string;
  stepCount: number;
  replans: number;
  completionStatus: string;
  totalLatencyMs?: number;
  failureCode?: string;
}

export function recordPlanEvent(eventName: string, data: PlanTelemetryData): void {
  try {
    logAIEvent(eventName as any, {
      correlationId: data.correlationId,
      agentRunId: data.agentRunId,
      planId: data.planId,
      taskType: data.taskType,
      skillId: data.skillId,
      stepCount: data.stepCount,
      replans: data.replans,
      status: data.completionStatus,
      totalLatencyMs: data.totalLatencyMs,
      failureCode: data.failureCode,
    } as any);
  } catch (_e) {
    // Non-blocking telemetry
  }
}
