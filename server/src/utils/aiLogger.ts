/**
 * Structured Production-Safe AI Logger.
 * Guarantees that prompts, credentials, raw model reasoning, and sensitive retrieved chunks
 * are NEVER logged to standard output or telemetry logs.
 */

export interface AILogMetadata {
  correlationId: string;
  userId?: string;
  mode?: "rag" | "agent";
  task?: string;
  model?: string;
  latencyMs?: number;
  tokens?:
    | {
        prompt: number;
        completion: number;
        total: number;
      }
    | number;
  status?: string;
  errorCode?: string;
  iteration?: number;
  tool?: string;
  agentRunId?: string;
  message?: string;
  promptVersion?: string;
  details?: Record<string, any>;
}

export function logAIEvent(
  event:
    | "AI_REQUEST_START"
    | "LLM_CALL"
    | "AI_REQUEST_COMPLETE"
    | "AI_REQUEST_FAILED"
    | "AI_REQUEST_CANCELLED"
    | "AGENT_LIFECYCLE",
  meta: AILogMetadata
): void {
  // Production-safe JSON structured logging
  const safePayload: Record<string, any> = {
    timestamp: new Date().toISOString(),
    event,
    correlationId: meta.correlationId,
  };

  if (meta.userId) safePayload.userId = meta.userId;
  if (meta.mode) safePayload.mode = meta.mode;
  if (meta.task) safePayload.task = meta.task;
  if (meta.model) safePayload.model = meta.model;
  if (meta.promptVersion) safePayload.promptVersion = meta.promptVersion;
  if (meta.latencyMs !== undefined) safePayload.latencyMs = meta.latencyMs;
  if (typeof meta.tokens === "number") {
    safePayload.tokens = { total: meta.tokens };
  } else if (meta.tokens) {
    safePayload.tokens = meta.tokens;
  }
  if (meta.status) safePayload.status = meta.status;
  if (meta.errorCode) safePayload.errorCode = meta.errorCode;
  if (meta.iteration !== undefined) safePayload.iteration = meta.iteration;
  if (meta.tool) safePayload.tool = meta.tool;
  if (meta.agentRunId) safePayload.agentRunId = meta.agentRunId;
  if (meta.message) safePayload.message = meta.message;

  // Print formatted log with tag
  console.log(`[${event}] ${JSON.stringify(safePayload)}`);
}
