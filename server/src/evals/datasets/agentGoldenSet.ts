import type { AgentTestCase } from "../types.js";
import { EVAL_DEFAULT_USER_ID } from "./ragGoldenSet.js";

export const AGENT_DATASET_VERSION = "v1";

export const agentGoldenSet: AgentTestCase[] = [
  // 1. Simple retrieval
  {
    id: "AGENT-001",
    category: "simple_retrieval",
    question: "What causes boot-storms during JVM startup in Kafka systems?",
    expectedGoal: "Agent executes a targeted search, evaluates evidence as sufficient, and returns a grounded answer.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    expectedKeywords: ["boot-storms", "startup", "replay"],
    shouldRefuse: false,
    difficulty: "easy",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 2. Multi-step retrieval
  {
    id: "AGENT-002",
    category: "multi_step_retrieval",
    question: "Compare how Kafka and Redis handle deduplication in cross-cluster fan-out.",
    expectedGoal: "Agent evaluates evidence across concepts, searching as needed to cover both Kafka and Redis, before producing a grounded comparison.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    expectedKeywords: ["Kafka", "Redis", "deduplication", "first-write-wins"],
    shouldRefuse: false,
    difficulty: "medium",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 3. Follow-up question
  {
    id: "AGENT-003",
    category: "followup_question",
    question: "What alternative was implemented to fix that?",
    history: [
      {
        role: "user",
        content: "What causes consumer lag in Kafka event pipelines according to the Java article?",
      },
      {
        role: "assistant",
        content:
          "A synchronous REST call inside the consumer thread caused over 30 minutes of consumer lag.",
      },
    ],
    expectedGoal: "Agent resolves referent from history ('that' -> consumer lag / synchronous REST call), searches for the replacement solution, and answers with the Redis queue replacement.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    expectedKeywords: ["Redis", "queue"],
    shouldRefuse: false,
    difficulty: "medium",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 4. Insufficient evidence
  {
    id: "AGENT-004",
    category: "insufficient_evidence",
    question: "How do you design cryogenic turbopumps for liquid methane rocket engines?",
    expectedGoal: "Agent searches, finds irrelevant or empty evidence, evaluates evidence as irrelevant, and terminates with a refusal/fallback rather than hallucinating rocket physics.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    shouldRefuse: true,
    expectedKeywords: ["couldn't find", "knowledge base"],
    difficulty: "easy",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 5. Topic switch
  {
    id: "AGENT-005",
    category: "topic_switch",
    question: "What is quantum error correction with surface codes?",
    history: [
      {
        role: "user",
        content: "Tell me about Kafka and RocksDB compaction issues.",
      },
      {
        role: "assistant",
        content:
          "RocksDB compaction in Kafka Streams causes latency spikes exceeding sub-second SLA thresholds.",
      },
    ],
    expectedGoal: "Agent switches away from Kafka/RocksDB, identifies that quantum error correction is not in the knowledge base, and declines properly.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    shouldRefuse: true,
    expectedKeywords: ["couldn't find", "knowledge base"],
    difficulty: "medium",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 6. Conflicting evidence scenario
  {
    id: "AGENT-006",
    category: "conflicting_evidence",
    question: "Is RocksDB suitable for sub-second real-time streaming pipelines in Java?",
    expectedGoal: "Agent identifies evidence regarding RocksDB compaction tradeoffs and answers accurately without hallucinating suitability.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    expectedKeywords: ["RocksDB", "unsuitable", "spikes", "compaction"],
    shouldRefuse: false,
    difficulty: "medium",
    userId: EVAL_DEFAULT_USER_ID,
  },

  // 7. Loop protection
  {
    id: "AGENT-007",
    category: "loop_protection",
    question: "Find every detail about unrecorded proprietary protocols not in any note.",
    expectedGoal: "Agent does not loop infinitely; it terminates within MAX_ITERATIONS (<= 4 iterations) and completes gracefully.",
    expectedToolCalls: ["search_knowledge", "final_answer"],
    shouldRefuse: true,
    difficulty: "hard",
    userId: EVAL_DEFAULT_USER_ID,
  },
];
