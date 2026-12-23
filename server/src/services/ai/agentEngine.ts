import { runAgentOrchestrator } from "../agent/agentOrchestrator.js";
import type { AgentProgressEvent, AgentResponse } from "../agent/agentTypes.js";

export type { AgentStep, AgentResponse, EvidenceEvaluation, AgentProgressEvent } from "../agent/agentTypes.js";
export { runAgentOrchestrator } from "../agent/agentOrchestrator.js";

/**
 * ReAct-based Agent Engine executing multi-step autonomous planning, tool execution,
 * and evidence-grounded synthesis over personal knowledge.
 */
export async function runAgentTask(
  userPrompt: string,
  userId: string,
  itemId?: string,
  collectionId?: string,
  history: { role: string; content: string }[] = [],
  onProgress?: (event: AgentProgressEvent) => void,
  signal?: AbortSignal,
  disablePlanning?: boolean
): Promise<AgentResponse> {
  return runAgentOrchestrator({
    question: userPrompt,
    userId,
    itemId,
    collectionId,
    history,
    onProgress,
    signal,
    disablePlanning,
  });
}
