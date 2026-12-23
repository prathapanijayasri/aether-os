/**
 * Phase 10: Efficiency Evaluation Golden Dataset
 *
 * Curated cases measuring:
 * - Unnecessary tool call avoidance
 * - Context token bounding and reduction
 * - Deduplication across vector, text, graph, and web
 * - Deterministic planner bypass
 * - Scoped query caching
 * - Irrelevant evidence filtering
 */

export const EFFICIENCY_DATASET_VERSION = "v1";

export interface EfficiencyTestCase {
  id: string;
  name: string;
  category: "tool_avoidance" | "context_bounding" | "deduplication" | "shortcut" | "relevance_filtering" | "caching";
  question: string;
  taskType: string;
  expectedBypassPlanner?: boolean;
  expectedMaxToolCalls: number;
  expectedMaxTokens?: number;
  mockEvidence?: Array<{ text: string; itemId?: string; sourceId?: string; score?: number; title?: string }>;
  mockWebEvidence?: Array<{ url: string; title: string; snippet: string }>;
  mockMemories?: Array<{ memoryId: string; content: string; type: string }>;
  expectedDuplicatesRemoved?: number;
  expectedFilteredCount?: number;
  description: string;
}

export const efficiencyGoldenSet: EfficiencyTestCase[] = [
  {
    id: "eff_01",
    name: "Simple QA Single Retrieval Path",
    category: "tool_avoidance",
    question: "What is Kafka?",
    taskType: "SIMPLE_QA",
    expectedBypassPlanner: true,
    expectedMaxToolCalls: 2,
    description: "Simple definitional query must not shotgun search_knowledge + web + memory + graph.",
  },
  {
    id: "eff_02",
    name: "Fast-Path Planner Bypass for Definitional Query",
    category: "shortcut",
    question: "What is RocksDB?",
    taskType: "SIMPLE_QA",
    expectedBypassPlanner: true,
    expectedMaxToolCalls: 2,
    description: "Direct definitional inquiry bypasses planner with 0ms planning overhead.",
  },
  {
    id: "eff_03",
    name: "Fast-Path Memory Preference Query",
    category: "shortcut",
    question: "What did I tell you about my favorite programming language?",
    taskType: "MEMORY_TASK",
    expectedBypassPlanner: true,
    expectedMaxToolCalls: 2,
    description: "Memory preference inquiry routes directly to memory search without full planning.",
  },
  {
    id: "eff_04",
    name: "Duplicate Knowledge Chunk Deduplication",
    category: "deduplication",
    question: "How does Kafka handle log compaction?",
    taskType: "SIMPLE_QA",
    expectedMaxToolCalls: 2,
    mockEvidence: [
      { text: "Kafka log compaction retains the latest message for each key.", itemId: "item_kafka_1", score: 0.95 },
      { text: "Kafka log compaction retains the latest message for each key.", itemId: "item_kafka_1", score: 0.95 },
      { text: "Log compaction is handled by cleaner threads in Kafka.", itemId: "item_kafka_2", score: 0.88 },
    ],
    expectedDuplicatesRemoved: 1,
    description: "Identical chunks retrieved via vector and keyword search must be deduplicated by itemId/text.",
  },
  {
    id: "eff_05",
    name: "Duplicate Web URL Deduplication",
    category: "deduplication",
    question: "Latest features in Python 3.13",
    taskType: "RESEARCH",
    expectedMaxToolCalls: 4,
    mockWebEvidence: [
      { url: "https://docs.python.org/3/whatsnew/3.13.html?utm_source=test", title: "Python 3.13", snippet: "Free-threaded CPython..." },
      { url: "https://docs.python.org/3/whatsnew/3.13.html", title: "Python 3.13 Release", snippet: "Free-threaded CPython..." },
      { url: "https://realpython.com/python313/", title: "Python 3.13 Guide", snippet: "JIT compiler..." },
    ],
    expectedDuplicatesRemoved: 1,
    description: "Web results with identical canonical URLs (ignoring UTM parameters) must be deduplicated.",
  },
  {
    id: "eff_06",
    name: "Irrelevant Evidence Filtering",
    category: "relevance_filtering",
    question: "What is Apache Kafka used for?",
    taskType: "SIMPLE_QA",
    expectedMaxToolCalls: 2,
    mockEvidence: [
      { text: "Kafka is a distributed streaming platform used for building real-time data pipelines.", itemId: "item_1", score: 0.9, title: "Kafka Overview" },
      { text: "Chocolate chip cookies recipe requires flour, butter, brown sugar, and eggs.", itemId: "item_recipe", score: 0.05, title: "Cookie Recipe" },
    ],
    expectedFilteredCount: 1,
    description: "Completely unrelated evidence chunks with near-zero relevance score and no query overlap must be dropped.",
  },
  {
    id: "eff_07",
    name: "Context Token Budget Enforcement",
    category: "context_bounding",
    question: "Explain the architecture of distributed streaming systems with Kafka.",
    taskType: "SIMPLE_QA",
    expectedMaxToolCalls: 2,
    expectedMaxTokens: 2650,
    description: "Context assembly must clamp within SIMPLE_QA budget (max 2650 tokens).",
  },
  {
    id: "eff_08",
    name: "Tenant-Scoped Query Cache Hit",
    category: "caching",
    question: "Tell me about Redis caching.",
    taskType: "SIMPLE_QA",
    expectedMaxToolCalls: 1,
    description: "Repeated search for identical query within the same user session serves from cache without re-querying database.",
  },
  {
    id: "eff_09",
    name: "Memory Task Excludes Unrelated Web Blocks",
    category: "tool_avoidance",
    question: "What are my goals for Q3?",
    taskType: "MEMORY_TASK",
    expectedMaxToolCalls: 2,
    mockMemories: [
      { memoryId: "mem_1", content: "Deliver AetherOS Phase 10 evaluation benchmarks", type: "goal" },
    ],
    description: "Personal memory task should not inject empty web search blocks or graph traversal prompts.",
  },
  {
    id: "eff_10",
    name: "Observation Compression on Large JSON Output",
    category: "context_bounding",
    question: "List all items in my collection",
    taskType: "SIMPLE_QA",
    expectedMaxToolCalls: 2,
    description: "Large JSON listing must be deterministically compressed, stripping raw MongoDB internals.",
  },
];
