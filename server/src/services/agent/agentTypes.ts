export interface AgentStep {
  stepIndex: number;
  tool: string;
  query?: string;
  thought: string;
  resultSummary: string;
}

export type RetrievalScoreSource = "vector" | "text" | "rrf";

export interface RetrievalScore {
  source: RetrievalScoreSource;
  value: number;
}

export interface AgentEvidence {
  sourceId: string;
  chunkId?: string;
  text: string;
  score?: number;
  scoreSource?: RetrievalScoreSource;
  retrievalScore?: RetrievalScore;
  query: string;
  itemId?: string;
  title?: string;
  type?: "knowledge" | "web";
  url?: string;
  domain?: string;
  publishedAt?: string;
  retrievedAt?: string;
}

export interface AgentWebEvidence {
  sourceId: string;
  title: string;
  url: string;
  snippet: string;
  sourceDomain: string;
  publishedAt?: string;
  relevance?: number;
  retrievedAt: string;
  trustTier?: string;
}

export interface AgentToolCallTrace {
  tool: string;
  input: string;
  resultCount: number;
  thought?: string;
}

export type EvidenceQuality = "sufficient" | "weak" | "irrelevant" | "conflicting";

export interface EvidenceEvaluation {
  sufficient: boolean;
  confidence: number;
  reason: string;
  evidenceQuality: EvidenceQuality;
  missingInformation: string[];
  suggestedSearches: string[];
}

export interface AgentTelemetry {
  decisionCalls: number;
  evaluatorCalls: number;
  finalAnswerCalls: number;
  webSearchCalls?: number;
  webSearchLatencyMs?: number;
  graphSearchCalls?: number;
  graphSearchLatencyMs?: number;
  planningLatencyMs?: number;
  retrievalLatencyMs?: number;
  evaluationLatencyMs?: number;
  synthesisLatencyMs?: number;
  totalLlmCalls: number;
  totalLatencyMs: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  promptVersion?: string;
  contextBreakdown?: any;
  parallelStepLatencySavedMs?: number;
  budgetRejections?: number;
  contextualized?: boolean;
  contextualizationReason?: string;
  retrievalQuery?: string;
  contextMessageCount?: number;
  contextualizationLatencyMs?: number;
}

export interface AgentSource {
  itemId?: string;
  chunkId?: string;
  title: string;
  text: string;
  url?: string;
  score?: number;
  type?: "knowledge" | "memory" | "web" | "graph";
  domain?: string;
  publishedAt?: string;
  retrievedAt?: string;
}

export interface AgentGraphEvidence {
  query: string;
  target?: string;
  entities: Array<{ id: string; canonicalName: string; entityType: string }>;
  relations: Array<{ subject: string; predicate: string; object: string }>;
  paths: string[];
  summary: string;
  supportingChunksCount: number;
}

export interface AgentState {
  userId: string;
  itemId?: string;
  collectionId?: string;
  originalQuestion: string;
  conversationContext: { role: string; content: string }[];
  toolCalls: AgentToolCallTrace[];
  observations: string[];
  collectedEvidence: AgentEvidence[];
  collectedMemories?: AgentMemoryEvidence[];
  collectedWebEvidence?: AgentWebEvidence[];
  collectedGraphEvidence?: AgentGraphEvidence[];
  iterationCount: number;
  steps: AgentStep[];
  lastEvaluation?: EvidenceEvaluation;
  finalAnswer?: string;
  isComplete: boolean;
  telemetry?: AgentTelemetry;
}

export interface AgentResponse {
  answer: string;
  steps: AgentStep[];
  sources: AgentSource[];
  telemetry?: AgentTelemetry;
  plan?: any;
}

export type ToolName =
  | "search_knowledge"
  | "get_conversation_context"
  | "final_answer"
  | "list_knowledge_items"
  | "get_knowledge_item"
  | "compare_knowledge"
  | "refine_search"
  | "search_memory"
  | "save_memory"
  | "update_memory"
  | "delete_memory"
  | "web_search"
  | "search_knowledge_graph";

export interface SearchKnowledgeGraphInput {
  query: string;
  target?: string;
  maxHops?: number;
  relationTypes?: string[];
  limit?: number;
}

export interface WebSearchInput {
  query: string;
  recency?: number;
  domains?: string[];
  maxResults?: number;
}

export interface SearchMemoryInput {
  query: string;
  type?: string;
  limit?: number;
}

export interface SaveMemoryInput {
  content: string;
  type?: "preference" | "goal" | "project_context" | "personal_context" | "learning_context" | "instruction";
  confidence?: number;
}

export interface UpdateMemoryInput {
  memoryId: string;
  content?: string;
  type?: "preference" | "goal" | "project_context" | "personal_context" | "learning_context" | "instruction";
  status?: "active" | "superseded" | "deleted";
}

export interface DeleteMemoryInput {
  memoryId?: string;
  query?: string;
}

export interface AgentMemoryEvidence {
  memoryId: string;
  type: string;
  content: string;
  confidence: number;
  source: string;
}

export interface ListKnowledgeItemsInput {
  query?: string;
  type?: "link" | "pdf" | "youtube" | "note" | "github";
  status?: "pending" | "processing" | "ready" | "failed";
  tags?: string[];
  limit?: number;
}

export interface GetKnowledgeItemInput {
  itemId: string;
}

export interface CompareKnowledgeInput {
  topics?: string[];
  itemIds?: string[];
  query?: string;
}

export interface RefineSearchInput {
  originalQuery: string;
  refinementIntent?: string;
}

export interface ToolDecision {
  thought: string;
  tool: ToolName;
  input: string | Record<string, any>;
}

export type AgentProgressEvent =
  | { type: "agent_start"; question: string }
  | { type: "agent_step"; iteration: number; status: string; tool: string }
  | { type: "agent_tool_start"; tool: string; sanitizedInput?: string }
  | { type: "agent_tool_result"; tool: string; resultCount: number; latencyMs?: number }
  | { type: "agent_evidence"; count: number; itemIds: string[] }
  | { type: "agent_evaluation"; quality: string; sufficient: boolean; confidence: number }
  | { type: "agent_final_start"; status: string }
  | { type: "agent_final_token"; token: string }
  | { type: "agent_complete"; finalAnswer: string; stepsCount: number; sourcesCount: number };

export interface AgentOrchestratorParams {
  question: string;
  userId: string;
  itemId?: string;
  collectionId?: string;
  history?: { role: string; content: string }[];
  onProgress?: (event: AgentProgressEvent) => void;
  signal?: AbortSignal;
  disablePlanning?: boolean;
}
