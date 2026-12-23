import type { RagTestCase } from "../types.js";

export const RAG_DATASET_VERSION = "v1";
export const EVAL_DEFAULT_USER_ID = "user_3Gl1NaWX9DmaiEk782JGsIQZcg4";
export const JAVA_ARTICLE_ITEM_ID = "6a5fb2d04736e56f0abd2371";

export const ragGoldenSet: RagTestCase[] = [
  // A. Direct factual retrieval
  {
    id: "RAG-001",
    category: "direct_factual",
    question: "Why shouldn't Kafka be used for low latency communication?",
    expectedAnswer:
      "Kafka is inherently asynchronous and adds latency at each publish, consume, and process hop. For real-time communication systems requiring sub-second or millisecond responses, this cumulative latency and compaction-driven spikes violate real-time requirements.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["asynchronous", "latency", "real-time", "hop"],
    shouldRefuse: false,
    difficulty: "easy",
    tags: ["kafka", "latency", "direct_retrieval"],
    userId: EVAL_DEFAULT_USER_ID,
  },
  {
    id: "RAG-002",
    category: "direct_factual",
    question: "What causes boot-storms during JVM startup in Kafka-based systems?",
    expectedAnswer:
      "Kafka event replay during JVM startup causes boot-storms that disable Kubernetes HPA autoscaling and cause major startup delays.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["boot-storms", "startup", "replay", "Kubernetes"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["kafka", "jvm", "boot-storms"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // B. Specific fact retrieval
  {
    id: "RAG-003",
    category: "specific_fact",
    question: "What specific problem occurs when using Kafka Streams with RocksDB?",
    expectedAnswer:
      "Using Kafka Streams with RocksDB introduces unpredictable compaction-driven latency spikes, making it unsuitable for sub-second real-time requirements in Java systems.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["RocksDB", "compaction", "latency spikes", "sub-second"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["rocksdb", "kafka_streams", "compaction"],
    userId: EVAL_DEFAULT_USER_ID,
  },
  {
    id: "RAG-004",
    category: "specific_fact",
    question: "How did replacing Global State Stores with Redis impact JVM startup times?",
    expectedAnswer:
      "Replacing Global State Stores with Redis yielded a 60% improvement in JVM startup times during boot-storms.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["60%", "Redis", "startup", "Global State Stores"],
    shouldRefuse: false,
    difficulty: "hard",
    tags: ["redis", "jvm", "metrics"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // C. Multi-concept retrieval
  {
    id: "RAG-005",
    category: "multi_concept",
    question: "What is the relationship between Kafka and RocksDB in event-driven systems?",
    expectedAnswer:
      "Kafka Streams uses RocksDB as its internal embedded state store. However, RocksDB's compaction process creates latency spikes that disrupt Kafka's stream processing under strict low-latency requirements.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["Kafka", "RocksDB", "state store", "compaction"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["kafka", "rocksdb", "multi_concept"],
    userId: EVAL_DEFAULT_USER_ID,
  },
  {
    id: "RAG-006",
    category: "multi_concept",
    question: "How does Redis deduplication compare to Kafka deduplication in cross-cluster fan-out?",
    expectedAnswer:
      "Kafka-based deduplication for cross-cluster fan-out introduces unavoidable polling latency at every hop, whereas a Redis first-write-wins pattern reduces this overhead to near-zero.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["Redis", "Kafka", "deduplication", "first-write-wins", "latency"],
    shouldRefuse: false,
    difficulty: "hard",
    tags: ["redis", "kafka", "deduplication"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // D. Out-of-domain question (Refusal / Fallback)
  {
    id: "RAG-007",
    category: "out_of_domain",
    question: "What is quantum computing and how do qubits achieve superposition?",
    expectedAnswer: "I couldn't find any relevant information in your knowledge base.",
    shouldRefuse: true,
    expectedKeywords: ["couldn't find", "knowledge base"],
    difficulty: "easy",
    tags: ["out_of_domain", "refusal", "quantum"],
    userId: EVAL_DEFAULT_USER_ID,
  },
  {
    id: "RAG-008",
    category: "out_of_domain",
    question: "What are the optimal soil pH levels for growing organic tomatoes?",
    expectedAnswer: "I couldn't find any relevant information in your knowledge base.",
    shouldRefuse: true,
    expectedKeywords: ["couldn't find", "knowledge base"],
    difficulty: "easy",
    tags: ["out_of_domain", "refusal", "gardening"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // E. Conversational follow-up
  {
    id: "RAG-009",
    category: "conversational_followup",
    question: "Why is it problematic for real-time systems?",
    history: [
      {
        role: "user",
        content: "What does the Java article discuss regarding event-driven design?",
      },
      {
        role: "assistant",
        content:
          "The article discusses how event-driven architecture using Kafka is asynchronous by default, creating cumulative hop latency and cache mismatch across microservice pods.",
      },
      {
        role: "user",
        content: "What are its main disadvantages?",
      },
      {
        role: "assistant",
        content:
          "Its main disadvantages include latency accumulation at each message hop, cache divergence across service instances, boot-storms during JVM startup, and consumer lag.",
      },
    ],
    expectedAnswer:
      "Event-driven architecture with Kafka is problematic for real-time systems because eventual consistency is functionally equivalent to failure in critical paths like call signaling, presence updates, and agent state transitions.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["real-time", "eventual consistency", "failure", "latency"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["conversational", "follow_up", "coreference"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // F. Topic switch
  {
    id: "RAG-010",
    category: "topic_switch",
    question: "What is quantum annealing?",
    history: [
      {
        role: "user",
        content: "Explain Kafka consumer lag and how blocking synchronous calls cause it.",
      },
      {
        role: "assistant",
        content:
          "A single blocking synchronous call inside a Kafka consumer thread can cascade into over 30 minutes of consumer lag, causing bulk operations to fail.",
      },
    ],
    expectedAnswer: "I couldn't find any relevant information in your knowledge base.",
    shouldRefuse: true,
    expectedKeywords: ["couldn't find", "knowledge base"],
    difficulty: "medium",
    tags: ["conversational", "topic_switch", "refusal"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // G. Ambiguous / coreference query
  {
    id: "RAG-011",
    category: "coreference",
    question: "What happens if a single blocking synchronous call is made inside it?",
    history: [
      {
        role: "user",
        content: "Tell me about Kafka consumer threads in real-time pipelines.",
      },
      {
        role: "assistant",
        content:
          "Kafka consumer threads process event streams from partitions to update local in-memory caches.",
      },
    ],
    expectedAnswer:
      "If a single blocking synchronous call is made inside a Kafka consumer thread, it can cascade into over thirty minutes of consumer lag, failing bulk operations and leaving state inconsistent.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["thirty minutes", "consumer lag", "blocking"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["coreference", "pronoun_resolution"],
    userId: EVAL_DEFAULT_USER_ID,
  },

  // H. Noisy wording / paraphrasing
  {
    id: "RAG-012",
    category: "noisy_wording",
    question: "can u explain why kafka is bad for super fast low latency stuff??",
    expectedAnswer:
      "Kafka is not recommended for low-latency systems because its asynchronous message-passing creates multi-hop latency and compaction spikes from RocksDB that fail strict sub-second real-time requirements.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["latency", "asynchronous", "real-time"],
    shouldRefuse: false,
    difficulty: "easy",
    tags: ["noisy_wording", "paraphrase"],
    userId: EVAL_DEFAULT_USER_ID,
  },
  {
    id: "RAG-013",
    category: "noisy_wording",
    question: "deduplication cross cluster redis vs kafka how do they differ?",
    expectedAnswer:
      "Kafka deduplication introduces polling delay at each cluster hop, whereas Redis uses a first-write-wins pattern to eliminate that latency overhead.",
    expectedItemIds: [JAVA_ARTICLE_ITEM_ID],
    expectedKeywords: ["Redis", "Kafka", "deduplication"],
    shouldRefuse: false,
    difficulty: "medium",
    tags: ["noisy_wording", "keywords_only"],
    userId: EVAL_DEFAULT_USER_ID,
  },
];
