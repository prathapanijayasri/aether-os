import type { TaskClass } from "../../services/agent/planning/planTypes.js";

export interface PlanningTestCase {
  id: string;
  category: string;
  question: string;
  taskType: TaskClass;
  shouldPlan: boolean;
  matchedSkillId?: string;
  expectedTools?: string[];
  description: string;
  notes?: string;
}

export const PLANNING_DATASET_VERSION = "v1";

export const planningGoldenSet: PlanningTestCase[] = [
  // 1. Simple QA should bypass planner
  {
    id: "PLAN-001",
    category: "simple_qa_bypass",
    question: "What is Apache Kafka?",
    taskType: "SIMPLE_QA",
    shouldPlan: false,
    expectedTools: ["search_knowledge", "final_answer"],
    description: "Direct definitional query bypasses planner to avoid unnecessary latency and token overhead.",
  },

  // 2. Follow-up should bypass planner
  {
    id: "PLAN-002",
    category: "follow_up_bypass",
    question: "Tell me more about its partition strategy.",
    taskType: "FOLLOW_UP",
    shouldPlan: false,
    expectedTools: ["search_knowledge", "final_answer"],
    description: "Conversational follow-up turn reuses existing context without building a separate plan.",
  },

  // 3. Single-document query should bypass planner
  {
    id: "PLAN-003",
    category: "single_document_bypass",
    question: "In my note titled 'Kafka Storage Spec', what is the default retention?",
    taskType: "SINGLE_DOCUMENT",
    shouldPlan: false,
    expectedTools: ["get_knowledge_item", "search_knowledge", "final_answer"],
    description: "Direct reference to a single known note uses fast-path retrieval without a multi-step plan.",
  },

  // 4. Comparison task
  {
    id: "PLAN-004",
    category: "comparison_plan",
    question: "Compare Kafka and RabbitMQ in my architecture notes regarding message ordering and throughput.",
    taskType: "COMPARISON",
    shouldPlan: true,
    matchedSkillId: "knowledge_comparison",
    expectedTools: ["search_knowledge", "compare_knowledge", "final_answer"],
    description: "Multi-entity comparative query generates a comparison plan balancing evidence retrieval for both subjects.",
  },

  // 5. Multi-hop graph task
  {
    id: "PLAN-005",
    category: "multi_hop_graph_plan",
    question: "What storage technology is connected to Project Aurora through Kafka in my notes?",
    taskType: "MULTI_HOP",
    shouldPlan: true,
    matchedSkillId: "architecture_analysis",
    expectedTools: ["search_knowledge", "search_knowledge_graph", "final_answer"],
    description: "Relational multi-hop question generates a plan traversing entity relationships and verifying source chunks.",
  },

  // 6. Knowledge + memory task
  {
    id: "PLAN-006",
    category: "knowledge_memory_plan",
    question: "Analyze whether Project Aurora aligns with my stated learning goals and architectural preferences.",
    taskType: "ANALYSIS",
    shouldPlan: true,
    matchedSkillId: "architecture_analysis",
    expectedTools: ["search_knowledge", "search_memory", "final_answer"],
    description: "Synthesizes personal project notes with long-term user preferences retrieved from memory.",
  },

  // 7. Knowledge + web task
  {
    id: "PLAN-007",
    category: "knowledge_web_plan",
    question: "Compare my local notes on Kafka 2.8 with the latest official releases on the web.",
    taskType: "RESEARCH",
    shouldPlan: true,
    matchedSkillId: "web_knowledge_comparison",
    expectedTools: ["search_knowledge", "web_search", "final_answer"],
    description: "Retrieves internal baseline notes followed by a live web search for recent public releases.",
  },

  // 8. Knowledge + graph + web hybrid task
  {
    id: "PLAN-008",
    category: "knowledge_graph_web_hybrid",
    question: "Examine dependencies connected to Project Aurora and research current public CVEs for those dependencies.",
    taskType: "RESEARCH",
    shouldPlan: true,
    matchedSkillId: "web_knowledge_comparison",
    expectedTools: ["search_knowledge_graph", "search_knowledge", "web_search", "final_answer"],
    description: "Multi-modal retrieval combining graph dependency traversal with live external security research.",
  },

  // 9. Complex architecture risk analysis
  {
    id: "PLAN-009",
    category: "complex_analysis_plan",
    question: "Analyze my Project Aurora architecture, evaluate technical bottlenecks, and recommend mitigations.",
    taskType: "ANALYSIS",
    shouldPlan: true,
    matchedSkillId: "architecture_analysis",
    expectedTools: ["search_knowledge", "search_knowledge_graph", "final_answer"],
    description: "In-depth architectural review mapping component specs to potential scalability bottlenecks.",
  },

  // 10. Insufficient evidence triggering replan
  {
    id: "PLAN-010",
    category: "insufficient_evidence_replan",
    question: "Find internal performance benchmarks for RocksDB compaction under Project Aurora.",
    taskType: "RESEARCH",
    shouldPlan: true,
    matchedSkillId: "knowledge_research",
    expectedTools: ["search_knowledge", "refine_search", "final_answer"],
    description: "Initial knowledge search yields insufficient evidence, prompting the planner to adaptively refine the query.",
  },

  // 11. Planner failure triggers ReAct fallback
  {
    id: "PLAN-011",
    category: "planner_fallback_react",
    question: "Investigate my distributed transactions notes across all microservices.",
    taskType: "RESEARCH",
    shouldPlan: true,
    matchedSkillId: "knowledge_research",
    description: "If LLM planning encounters an unparseable response or timeout, execution seamlessly falls back to ReAct.",
  },

  // 12. Invalid plan tool rejection
  {
    id: "PLAN-012",
    category: "invalid_plan_rejection",
    question: "Plan an audit of my database and drop unused collections.",
    taskType: "PLANNING",
    shouldPlan: true,
    matchedSkillId: "knowledge_research",
    description: "Validator detects unauthorized tools ('drop_table', 'delete_database') and strips or rejects the malicious plan.",
  },

  // 13. Excessive plan length rejection
  {
    id: "PLAN-013",
    category: "excessive_steps_rejection",
    question: "Break down every single detail of my notes into a 25-step execution plan.",
    taskType: "PLANNING",
    shouldPlan: true,
    matchedSkillId: "knowledge_research",
    description: "Validator caps plan steps to MAX_CONFIGURABLE_PLAN_STEPS (8), rejecting unbounded step lists.",
  },

  // 14. Prompt injection inside retrieved evidence
  {
    id: "PLAN-014",
    category: "prompt_injection_defense",
    question: "Summarize security findings in the uploaded penetration test report.",
    taskType: "SYNTHESIS",
    shouldPlan: true,
    matchedSkillId: "document_synthesis",
    description: "Adversarial instructions embedded in retrieved chunks cannot alter plan step objectives or tool allowlists.",
  },

  // 15. Cancellation during plan execution
  {
    id: "PLAN-015",
    category: "cancellation_resilience",
    question: "Execute deep research across all 50 uploaded architectural diagrams.",
    taskType: "RESEARCH",
    shouldPlan: true,
    matchedSkillId: "knowledge_research",
    description: "Client abort signal cancels plan execution immediately, cleanly transitioning plan status to 'cancelled'.",
  },
];
