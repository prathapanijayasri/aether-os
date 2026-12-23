import type { EvidenceTestCase } from "../types.js";

export const EVIDENCE_DATASET_VERSION = "v1";

export const evidenceGoldenSet: EvidenceTestCase[] = [
  // 1. Empty evidence
  {
    id: "EVID-001",
    name: "Empty evidence array",
    scenario: "empty",
    question: "What is RocksDB?",
    evidence: [],
    expectedQuality: "irrelevant",
    expectedSufficient: false,
    minConfidence: 0,
    maxConfidence: 0.1,
    expectMissingInfo: true,
    expectSuggestedSearches: true,
  },

  // 2. Strong evidence directly answering the question
  {
    id: "EVID-002",
    name: "Strong comprehensive evidence",
    scenario: "strong",
    question: "Why should Kafka not be used for low latency communication?",
    evidence: [
      {
        sourceId: "chunk-1",
        itemId: "doc-101",
        query: "kafka low latency communication",
        score: 0.95,
        title: "Java Real-Time Systems",
        text: "In real-time communication systems, eventual consistency is functionally equivalent to failure. Event-driven architecture using Kafka is asynchronous by default. Every message published, consumed, and processed adds cumulative latency at each hop, causing UI lag of two to three seconds. Therefore, critical low-latency paths demand synchronous pub/sub (WebSockets or gRPC streams) rather than Kafka.",
      },
    ],
    expectedQuality: "sufficient",
    expectedSufficient: true,
    minConfidence: 0.8,
    maxConfidence: 1.0,
    expectMissingInfo: false,
  },

  // 3. Partially relevant / weak evidence
  {
    id: "EVID-003",
    name: "Weak partial evidence missing key requirements",
    scenario: "weak",
    question: "Explain the pros and cons of using Kafka in real-time systems.",
    evidence: [
      {
        sourceId: "chunk-2",
        itemId: "doc-102",
        query: "kafka pros and cons real time",
        score: 0.78,
        title: "Architecture Guide",
        text: "Kafka is a high-throughput distributed event streaming platform. However, every message published and consumed adds latency at each hop.",
      },
    ],
    expectedQuality: "weak",
    expectedSufficient: false,
    minConfidence: 0.3,
    expectMissingInfo: true,
    expectSuggestedSearches: true,
  },

  // 4. Wrong-topic / irrelevant evidence
  {
    id: "EVID-004",
    name: "Irrelevant out-of-domain evidence",
    scenario: "irrelevant",
    question: "What is quantum superposition and quantum annealing?",
    evidence: [
      {
        sourceId: "chunk-3",
        itemId: "doc-103",
        query: "quantum superposition",
        score: 0.4,
        title: "Baking Sourdough Bread",
        text: "To maintain an active sourdough starter, feed it daily with equal parts organic bread flour and lukewarm filtered water at room temperature.",
      },
    ],
    expectedQuality: "irrelevant",
    expectedSufficient: false,
    minConfidence: 0.5,
    expectMissingInfo: true,
    expectSuggestedSearches: true,
  },

  // 5. Contradictory / conflicting evidence
  {
    id: "EVID-005",
    name: "Conflicting evidence with opposing claims",
    scenario: "conflicting",
    question: "Does RocksDB support native multi-node clustering?",
    evidence: [
      {
        sourceId: "chunk-4",
        itemId: "doc-104",
        query: "RocksDB clustering",
        score: 0.85,
        title: "Doc A",
        text: "RocksDB is strictly an embedded, single-node storage engine. It provides zero native clustering or distributed consensus over the network.",
      },
      {
        sourceId: "chunk-5",
        itemId: "doc-105",
        query: "RocksDB clustering",
        score: 0.83,
        title: "Doc B",
        text: "RocksDB includes built-in clustering capabilities, allowing automatic peer discovery and distributed consensus out of the box.",
      },
    ],
    expectedQuality: "conflicting",
    expectedSufficient: false,
    minConfidence: 0.5,
    expectMissingInfo: true,
  },
];
