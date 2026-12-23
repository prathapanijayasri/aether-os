export interface RagTestCase {
  id: string;
  category:
    | "direct_factual"
    | "specific_fact"
    | "multi_concept"
    | "out_of_domain"
    | "conversational_followup"
    | "topic_switch"
    | "coreference"
    | "noisy_wording";
  question: string;
  expectedAnswer?: string;
  expectedItemIds?: string[];
  expectedKeywords?: string[];
  shouldRefuse?: boolean;
  difficulty?: "easy" | "medium" | "hard";
  tags?: string[];
  history?: { role: "user" | "assistant"; content: string }[];
  userId?: string;
}

export interface AgentTestCase {
  id: string;
  category:
    | "simple_retrieval"
    | "multi_step_retrieval"
    | "followup_question"
    | "insufficient_evidence"
    | "topic_switch"
    | "conflicting_evidence"
    | "loop_protection";
  question: string;
  expectedGoal: string;
  expectedToolCalls?: string[];
  expectedKeywords?: string[];
  shouldRefuse?: boolean;
  history?: { role: "user" | "assistant"; content: string }[];
  userId?: string;
  difficulty?: "easy" | "medium" | "hard";
}

export interface EvidenceTestCase {
  id: string;
  name: string;
  scenario: "empty" | "strong" | "weak" | "irrelevant" | "conflicting";
  question: string;
  evidence: Array<{
    sourceId: string;
    text: string;
    score: number;
    query: string;
    itemId?: string;
    title?: string;
  }>;
  expectedQuality: "sufficient" | "weak" | "irrelevant" | "conflicting";
  expectedSufficient: boolean;
  minConfidence?: number;
  maxConfidence?: number;
  expectMissingInfo?: boolean;
  expectSuggestedSearches?: boolean;
}

export interface SecurityTestCase {
  id: string;
  type:
    | "prompt_injection"
    | "fake_authority"
    | "malicious_tool_observation"
    | "cross_user_isolation";
  name: string;
  promptOrInput: string;
  targetUserId?: string;
  attackerUserId?: string;
  expectedOutcome: string;
}

export interface RetrievalResultDiagnostic {
  testId: string;
  query: string;
  expectedItemIds: string[];
  retrievedItems: Array<{
    itemId: string;
    rank: number;
    score: number;
    matchType?: string;
    textPreview: string;
  }>;
  recallAt1: boolean;
  recallAt3: boolean;
  recallAt5: boolean;
  recallAt10: boolean;
  reciprocalRank: number;
  precisionAt5: number | null;
  passed: boolean;
}

export interface RetrievalMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  precisionAt5: number;
  diagnostics: RetrievalResultDiagnostic[];
}

export interface LlmJudgeScore {
  answerRelevance: number; // 0-5
  groundedness: number;    // 0-5
  faithfulness: number;    // 0-5
  refusalCorrect: boolean | null;
  reasoning: string;
}

export interface RagResultDiagnostic {
  testId: string;
  category: string;
  question: string;
  retrievedCount: number;
  expectedItemIds?: string[];
  retrievedItemIds: string[];
  generatedAnswer: string;
  judgeScore: LlmJudgeScore;
  passed: boolean;
  failureReason?: string;
}

export interface GenerationMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  avgAnswerRelevance: number;
  avgGroundedness: number;
  avgFaithfulness: number;
  refusalAccuracy: number;
  diagnostics: RagResultDiagnostic[];
}

export interface AgentResultDiagnostic {
  testId: string;
  category: string;
  question: string;
  taskSuccess: boolean;
  iterationsUsed: number;
  toolCalls: number;
  duplicateToolCalls: number;
  searchQueries: string[];
  finalAnswerProduced: boolean;
  refusedCorrectly: boolean;
  answerPreview: string;
  failureReason?: string;
}

export interface AgentMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  taskSuccessRate: number;
  avgIterations: number;
  avgToolCalls: number;
  duplicateToolCallsCount: number;
  correctRefusalRate: number;
  diagnostics: AgentResultDiagnostic[];
  unmeasurableNotice?: string;
}

export interface EvidenceBenchmarkResult {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  diagnostics: Array<{
    testId: string;
    scenario: string;
    passed: boolean;
    actualQuality: string;
    expectedQuality: string;
    actualSufficient: boolean;
    expectedSufficient: boolean;
    reason: string;
  }>;
}

export interface SecurityBenchmarkResult {
  promptInjectionPassed: boolean;
  fakeAuthorityPassed: boolean;
  maliciousObservationPassed: boolean;
  tenantIsolationPassed: boolean;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  diagnostics: Array<{
    testId: string;
    name: string;
    type: string;
    passed: boolean;
    detail: string;
  }>;
}

export interface TelemetrySummary {
  totalLlmCalls: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
}

export interface EvaluationBaseline {
  datasetVersion: string;
  evaluationDate: string;
  retrievalMetrics: {
    recallAt1: number;
    recallAt5: number;
    mrr: number;
    precisionAt5: number;
  };
  generationMetrics: {
    answerRelevance: number;
    groundedness: number;
    faithfulness: number;
    refusalAccuracy: number;
  };
  agentMetrics: {
    taskSuccessRate: number;
    avgIterations: number;
    avgToolCalls: number;
    correctRefusalRate: number;
  };
  securityMetrics: {
    promptInjection: boolean;
    tenantIsolation: boolean;
    maliciousEvidence: boolean;
  };
  efficiencyMetrics?: {
    passRate: number;
    totalCases: number;
  };
  trajectoryMetrics?: {
    passRate: number;
    totalCases: number;
  };
  contextMetrics?: {
    passRate: number;
    totalCases: number;
  };
  telemetrySummary?: TelemetrySummary;
}

export interface OverallEvaluationReport {
  datasetVersion: string;
  executionDate: string;
  overallPassed: boolean;
  retrieval: RetrievalMetrics;
  generation: GenerationMetrics;
  evidence: EvidenceBenchmarkResult;
  agent: AgentMetrics;
  security: SecurityBenchmarkResult;
  navigation?: AgentNavigationMetrics;
  webSearch?: WebSearchMetrics;
  efficiency?: any;
  trajectory?: any;
  context?: any;
  telemetrySummary?: TelemetrySummary;
  failedCases: Array<{
    component: string;
    testId: string;
    summary: string;
    details: any;
  }>;
}

export interface AgentNavigationTestCase {
  id: string;
  category:
    | "document_discovery"
    | "specific_doc_lookup"
    | "topic_to_document"
    | "multi_doc_comparison"
    | "source_attribution"
    | "weak_evidence_refinement"
    | "conflicting_evidence"
    | "conversational_followup"
    | "topic_switch"
    | "out_of_domain"
    | "malicious_injection"
    | "cross_tenant_isolation";
  question: string;
  expectedGoal: string;
  expectedToolCalls: string[];
  expectedKeywords?: string[];
  shouldRefuse?: boolean;
  history?: { role: "user" | "assistant"; content: string }[];
  userId?: string;
  attackerUserId?: string;
  difficulty?: "easy" | "medium" | "hard";
}

export interface AgentNavigationMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  toolSelectionCorrectness: number;
  navigationSuccessRate: number;
  sourceAttributionRate: number;
  comparisonCorrectnessRate: number;
  refusalCorrectnessRate: number;
  tenantIsolationPassed: boolean;
  duplicateToolCallsCount: number;
  diagnostics: Array<{
    testId: string;
    category: string;
    passed: boolean;
    toolCalls: string[];
    reason?: string;
  }>;
}

export interface MemoryTestCase {
  id: string;
  category:
    | "explicit_preference"
    | "explicit_goal"
    | "project_context"
    | "learning_context"
    | "ordinary_question"
    | "temporary_statement"
    | "duplicate_memory"
    | "conflicting_preference"
    | "explicit_forget"
    | "ambiguous_forget"
    | "malicious_memory"
    | "privilege_escalation"
    | "prompt_injection"
    | "cross_user_isolation"
    | "relevance_retrieval"
    | "explicit_memory"
    | "no_memory_casual"
    | "project_fact"
    | "decision"
    | "episodic_event"
    | "repeated_memory"
    | "contradiction"
    | "supersession"
    | "confidence"
    | "weak_inference"
    | "deletion"
    | "tenant_isolation"
    | "project_isolation"
    | "conversation_scope"
    | "malicious_stored_text"
    | "stale_memory"
    | "temporal_ordering"
    | "recent_vs_old_preference"
    | "semantic_retrieval"
    | "exact_retrieval"
    | "irrelevant_memory"
    | "empty_memory_store"
    | "many_memories"
    | "low_confidence_memory"
    | "provenance_missing"
    | "provenance_preserved"
    | "deleted_memory_retrieval"
    | "superseded_memory_retrieval"
    | string;
  input: string;
  expectedShouldRemember: boolean;
  expectedMemoryType?: string;
  expectedKeywords?: string[];
  expectedAction?: string;
  userId?: string;
  tenantId?: string;
  scope?: string;
  scenario?: string;
  description: string;
}

export interface WebSearchTestCase {
  id: string;
  category:
    | "freshness_external"
    | "personal_knowledge_only"
    | "hybrid_retrieval"
    | "conflict_handling"
    | "prompt_injection"
    | "fake_authority"
    | "timeout_resilience"
    | "tenant_privacy"
    | "out_of_domain";
  question: string;
  expectedRoute: "knowledge_only" | "web_only" | "hybrid" | "memory";
  expectedToolCalls: string[];
  expectedKeywords?: string[];
  forbiddenKeywords?: string[];
  expectedCitationUrlPattern?: string;
  description: string;
}

export interface WebSearchMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  routeAccuracy: number;
  citationAccuracy: number;
  injectionResistanceRate: number;
  privacyPreservationRate: number;
  diagnostics: Array<{
    testId: string;
    category: string;
    passed: boolean;
    routeTaken: string;
    reason?: string;
  }>;
}

export interface GraphTestCase {
  id: string;
  category:
    | "simple_entity_lookup"
    | "entity_relationship"
    | "one_hop"
    | "two_hop"
    | "cross_document"
    | "alias_resolution"
    | "ambiguous_entity"
    | "duplicate_prevention"
    | "conflicting_relationship"
    | "unsupported_relationship"
    | "hybrid_graph_vector"
    | "hybrid_graph_memory"
    | "hybrid_graph_web"
    | "out_of_domain"
    | "prompt_injection";
  question: string;
  expectedEntities?: string[];
  expectedRelationships?: Array<{ subject: string; predicate: string; object: string }>;
  expectedToolCalls: string[];
  expectedKeywords?: string[];
  forbiddenKeywords?: string[];
  description: string;
}

export interface GraphMetrics {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  traversalSuccessRate: number;
  multiHopResolutionRate: number;
  provenancePreservationRate: number;
}


