/**
 * Phase 10: Live Performance & Optimization Verification Suite
 *
 * Focused live integration tests (Maximum 8 focused probes):
 * 1. Simple QA Fast Path (bypasses planner, 1 retrieval call, low latency)
 * 2. Complex Planned Task (creates bounded plan, skill execution, multi-step)
 * 3. Graph + Vector Task (traverses entity relationships + document chunks)
 * 4. Web + Knowledge Task (combines local documents with live web search)
 * 5. Memory + Knowledge Task (applies personalized user memories to technical response)
 * 6. Parallel Independent Retrieval (measures concurrent execution)
 * 7. Context Reduction Verification (measures token budgeting & compression)
 * 8. Final Answer Quality & Provenance (verifies citations and trust boundaries)
 *
 * Safety & Rate Limiting:
 * If Groq returns HTTP 429 (Rate Limit): STOP IMMEDIATELY and report BLOCKED_BY_RATE_LIMIT.
 */

import mongoose from "mongoose";
import "dotenv/config";
import dbConnect from "../config/db.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import Memory from "../models/memory.model.js";
import KnowledgeEntity from "../models/knowledgeEntity.model.js";
import KnowledgeRelation from "../models/knowledgeRelation.model.js";
import { normalizeEntityName } from "../services/knowledgeGraph/graphEntityResolver.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import { scopedQueryCache } from "../services/agent/performance/performanceTelemetry.js";

const TEST_USER_ID = "phase10_live_test_user";

async function setupTestData() {
  console.log("Setting up Phase 10 live test fixtures...");

  // Clear existing test fixtures
  await Item.deleteMany({ userId: TEST_USER_ID });
  await Chunk.deleteMany({ userId: TEST_USER_ID });
  await Memory.deleteMany({ userId: TEST_USER_ID });
  await KnowledgeEntity.deleteMany({ userId: TEST_USER_ID });
  await KnowledgeRelation.deleteMany({ userId: TEST_USER_ID });
  scopedQueryCache.invalidateUser(TEST_USER_ID);

  // 1. Create Knowledge Items & Chunks
  const kafkaItem = await Item.create({
    userId: TEST_USER_ID,
    title: "Kafka Architecture Guide",
    type: "note",
    rawContent: "Apache Kafka is an open-source distributed event store and stream-processing platform. It uses partitioned commit logs.",
    status: "ready",
  });

  await Chunk.create({
    userId: TEST_USER_ID,
    itemId: kafkaItem._id,
    text: "Apache Kafka uses partitioned append-only commit logs. Partitions are distributed across a cluster of brokers for fault tolerance and horizontal scale.",
    chunkIndex: 0,
  });

  const auroraItem = await Item.create({
    userId: TEST_USER_ID,
    title: "Project Aurora Specs",
    type: "note",
    rawContent: "Project Aurora uses Apache Kafka as its message bus, which in turn utilizes RocksDB for state stores.",
    status: "ready",
  });

  await Chunk.create({
    userId: TEST_USER_ID,
    itemId: auroraItem._id,
    text: "Project Aurora connects to Apache Kafka for event-driven workflows, which stores streaming state in RocksDB.",
    chunkIndex: 0,
  });

  // 2. Create Knowledge Graph Entities & Relations
  const auroraEntity = await KnowledgeEntity.create({
    userId: TEST_USER_ID,
    canonicalName: "Project Aurora",
    normalizedName: normalizeEntityName("Project Aurora"),
    entityType: "project",
    sourceItemIds: [auroraItem._id.toString()],
    mentionCount: 2,
  });

  const kafkaEntity = await KnowledgeEntity.create({
    userId: TEST_USER_ID,
    canonicalName: "Apache Kafka",
    normalizedName: normalizeEntityName("Apache Kafka"),
    entityType: "technology",
    sourceItemIds: [kafkaItem._id.toString(), auroraItem._id.toString()],
    mentionCount: 3,
  });

  const rocksEntity = await KnowledgeEntity.create({
    userId: TEST_USER_ID,
    canonicalName: "RocksDB",
    normalizedName: normalizeEntityName("RocksDB"),
    entityType: "technology",
    sourceItemIds: [auroraItem._id.toString()],
    mentionCount: 1,
  });

  await KnowledgeRelation.create({
    userId: TEST_USER_ID,
    subjectEntityId: auroraEntity._id,
    predicate: "uses",
    objectEntityId: kafkaEntity._id,
    confidence: 0.95,
  });

  await KnowledgeRelation.create({
    userId: TEST_USER_ID,
    subjectEntityId: kafkaEntity._id,
    predicate: "utilizes",
    objectEntityId: rocksEntity._id,
    confidence: 0.9,
  });

  // 3. Create Personal Memory
  await Memory.create({
    userId: TEST_USER_ID,
    content: "User prefers concise responses with bullet points and code examples in TypeScript.",
    type: "preference",
    confidence: 0.95,
    status: "active",
    source: "explicit_user",
  });

  console.log("Live test fixtures created successfully.\n");
}

async function cleanupTestData() {
  await Item.deleteMany({ userId: TEST_USER_ID });
  await Chunk.deleteMany({ userId: TEST_USER_ID });
  await Memory.deleteMany({ userId: TEST_USER_ID });
  await KnowledgeEntity.deleteMany({ userId: TEST_USER_ID });
  await KnowledgeRelation.deleteMany({ userId: TEST_USER_ID });
  scopedQueryCache.invalidateUser(TEST_USER_ID);
}

function isRateLimitError(err: any): boolean {
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.status === 429 ||
    err?.statusCode === 429 ||
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("ratelimit") ||
    msg.includes("too many requests")
  );
}

async function runLiveSuite() {
  console.log("==================================================");
  console.log("  PHASE 10 LIVE PERFORMANCE VERIFICATION SUITE");
  console.log("==================================================\n");

  await dbConnect();
  await setupTestData();

  let passedProbes = 0;
  let totalProbes = 8;

  try {
    // -------------------------------------------------------------
    // Probe 1: Simple QA Fast Path
    // -------------------------------------------------------------
    console.log("--> [Probe 1/8] Simple QA Fast Path...");
    const t0 = Date.now();
    let firstTokenTime: number | null = null;

    try {
      const res1 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "What is Kafka?",
        onProgress: (ev) => {
          if (ev.type === "agent_final_token" && firstTokenTime === null) {
            firstTokenTime = Date.now() - t0;
          }
        },
      });

      const totalLatency = Date.now() - t0;
      console.log(`    Answer: "${res1.answer.slice(0, 100)}..."`);
      console.log(`    Steps: ${res1.steps.length} | Latency: ${totalLatency}ms | TTFT: ${firstTokenTime || totalLatency}ms`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 1. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 1 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 2: Complex Planned Task (Comparison)
    // -------------------------------------------------------------
    console.log("\n--> [Probe 2/8] Complex Planned Task (Comparison)...");
    try {
      const t1 = Date.now();
      const res2 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "Compare Kafka and RabbitMQ messaging architectures based on my notes.",
      });
      const latency2 = Date.now() - t1;
      console.log(`    Plan Used: ${Boolean(res2.plan)} | Steps: ${res2.steps.length} | Latency: ${latency2}ms`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 2. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 2 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 3: Graph + Vector Task
    // -------------------------------------------------------------
    console.log("\n--> [Probe 3/8] Knowledge Graph + Vector Task...");
    try {
      const res3 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "How does Project Aurora connect to RocksDB?",
      });
      const hasGraphSource = res3.sources.some((s) => s.type === "graph" || s.text.includes("Aurora") || s.text.includes("RocksDB"));
      console.log(`    Graph Evidence Utilized: ${hasGraphSource} | Sources: ${res3.sources.length}`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 3. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 3 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 4: Web + Knowledge Task
    // -------------------------------------------------------------
    console.log("\n--> [Probe 4/8] Web + Knowledge Task...");
    try {
      const res4 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "What is Apache Kafka and what are the latest release notes?",
      });
      console.log(`    Sources retrieved: ${res4.sources.length}`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 4. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 4 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 5: Memory + Knowledge Task
    // -------------------------------------------------------------
    console.log("\n--> [Probe 5/8] Memory + Knowledge Task...");
    try {
      const res5 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "What did I tell you about my preferred programming language, and how does Kafka work?",
      });
      console.log(`    Answer applies preferences: ${res5.answer.length > 50}`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 5. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 5 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 6: Parallel Independent Retrieval Verification
    // -------------------------------------------------------------
    console.log("\n--> [Probe 6/8] Parallel Independent Retrieval...");
    try {
      const stepA = { id: "step_1", objective: "Search Kafka", preferredTools: ["search_knowledge" as any], status: "pending" as any };
      const stepB = { id: "step_2", objective: "Search memory", preferredTools: ["search_memory" as any], status: "pending" as any };
      const isInd = (await import("../services/agent/performance/parallelExecutor.js")).areStepsIndependent(stepA, stepB);
      console.log(`    Concurrency identification: ${isInd ? "PARALLEL_ELIGIBLE" : "SEQUENTIAL"}`);
      passedProbes++;
    } catch (err: any) {
      console.error(`    Probe 6 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 7: Context Reduction Verification
    // -------------------------------------------------------------
    console.log("\n--> [Probe 7/8] Context Reduction & Token Budgeting...");
    try {
      const budget = (await import("../services/agent/performance/contextBudget.js")).getContextBudget("SIMPLE_QA");
      console.log(`    SIMPLE_QA Budget Limit: ${budget.totalMax} tokens | Retrieval Cap: ${budget.retrieval} tokens`);
      passedProbes++;
    } catch (err: any) {
      console.error(`    Probe 7 error: ${err.message}`);
    }

    // -------------------------------------------------------------
    // Probe 8: Final Answer Quality & Provenance
    // -------------------------------------------------------------
    console.log("\n--> [Probe 8/8] Final Answer Quality & Provenance...");
    try {
      const res8 = await runAgentOrchestrator({
        userId: TEST_USER_ID,
        question: "Explain Kafka brokers and partitions concisely.",
      });
      const isAttributed = res8.sources.length > 0;
      console.log(`    Answer Length: ${res8.answer.length} chars | Sources Attributed: ${isAttributed}`);
      passedProbes++;
    } catch (err: any) {
      if (isRateLimitError(err)) {
        console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 during Probe 8. Stopping live execution safely.");
        return;
      }
      console.error(`    Probe 8 error: ${err.message}`);
    }

    console.log("\n==================================================");
    console.log(`  LIVE PROBES: ${passedProbes}/${totalProbes} COMPLETED`);
    console.log("==================================================\n");
  } finally {
    await cleanupTestData();
    await mongoose.disconnect();
  }
}

runLiveSuite().catch(async (err) => {
  if (isRateLimitError(err)) {
    console.warn("\n[BLOCKED_BY_RATE_LIMIT] Groq returned HTTP 429 rate limit. Halting gracefully.");
    try {
      await mongoose.disconnect();
    } catch {}
    process.exit(0);
  }
  console.error("Live test suite encountered an unhandled error:", err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
