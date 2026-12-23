import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import AgentRun from "../models/agentRun.model.js";
import Memory from "../models/memory.model.js";
import KnowledgeEntity from "../models/knowledgeEntity.model.js";
import KnowledgeRelation from "../models/knowledgeRelation.model.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import { generateEmbedding } from "../services/ai/embeddingService.js";

async function runPhase9LiveTests() {
  console.log("================================================================================");
  console.log("   PHASE 9 LIVE TEST: AGENT PLANNING, SKILLS & TASK EXECUTION");
  console.log("================================================================================\n");

  await dbConnect();

  const testUser = `phase9_live_user_${Date.now()}`;
  let passed = 0;
  let failed = 0;

  try {
    // 1. Seed knowledge documents
    console.log("1. Seeding knowledge documents and graph entities for live test...");
    const dummyEmbedding = await generateEmbedding("Project Aurora Apache Kafka stream processing").catch(
      () => new Array(384).fill(0.05)
    );

    const docAurora = await Item.create({
      userId: testUser,
      title: "Project Aurora Architecture Overview",
      type: "note",
      content: "Project Aurora is an enterprise stream-processing framework built on Apache Kafka 2.8. It handles high-throughput financial transactions.",
      status: "ready",
      chunkCount: 1,
    });

    const chunkAurora = await Chunk.create({
      userId: testUser,
      itemId: docAurora._id,
      chunkIndex: 0,
      text: "Project Aurora is an enterprise stream-processing framework built on Apache Kafka 2.8. It handles high-throughput financial transactions.",
      embedding: dummyEmbedding,
    });

    const docKafka = await Item.create({
      userId: testUser,
      title: "Kafka Storage Engine Specification",
      type: "note",
      content: "Apache Kafka connects to RocksDB for high-performance persistent local state stores and partitioned key-value aggregations.",
      status: "ready",
      chunkCount: 1,
    });

    const chunkKafka = await Chunk.create({
      userId: testUser,
      itemId: docKafka._id,
      chunkIndex: 0,
      text: "Apache Kafka connects to RocksDB for high-performance persistent local state stores and partitioned key-value aggregations.",
      embedding: dummyEmbedding,
    });

    // 2. Seed knowledge graph
    const entityAurora = await KnowledgeEntity.create({
      userId: testUser,
      canonicalName: "Project Aurora",
      normalizedName: "project aurora",
      entityType: "project",
      sourceItemIds: [docAurora._id],
      sourceChunkIds: [chunkAurora._id],
      mentionCount: 1,
    });

    const entityKafka = await KnowledgeEntity.create({
      userId: testUser,
      canonicalName: "Apache Kafka",
      normalizedName: "apache kafka",
      aliases: ["kafka"],
      entityType: "technology",
      sourceItemIds: [docAurora._id, docKafka._id],
      sourceChunkIds: [chunkAurora._id, chunkKafka._id],
      mentionCount: 2,
    });

    const entityRocksDB = await KnowledgeEntity.create({
      userId: testUser,
      canonicalName: "RocksDB",
      normalizedName: "rocksdb",
      entityType: "technology",
      sourceItemIds: [docKafka._id],
      sourceChunkIds: [chunkKafka._id],
      mentionCount: 1,
    });

    await KnowledgeRelation.create({
      userId: testUser,
      subjectEntityId: entityAurora._id,
      predicate: "uses",
      objectEntityId: entityKafka._id,
      confidence: 0.98,
      sourceRefs: [{ itemId: docAurora._id, chunkId: chunkAurora._id, extractedAt: new Date() }],
    });

    await KnowledgeRelation.create({
      userId: testUser,
      subjectEntityId: entityKafka._id,
      predicate: "uses",
      objectEntityId: entityRocksDB._id,
      confidence: 0.96,
      sourceRefs: [{ itemId: docKafka._id, chunkId: chunkKafka._id, extractedAt: new Date() }],
    });

    // 3. Seed user memory
    await Memory.create({
      userId: testUser,
      content: "The user specializes in high-throughput distributed systems.",
      type: "preference",
      status: "active",
      confidence: 0.95,
      source: "explicit_user",
    });

    console.log("   Test knowledge, graph, and memory seeded successfully.\n");

    // =========================================================================
    // Probe 1: Simple QA Fast-Path (Bypasses Planner)
    // =========================================================================
    console.log("--- PROBE 1: Fast-Path Simple QA (Bypasses Planner) ---");
    const simpleRes = await runAgentOrchestrator({
      question: "What is Apache Kafka?",
      userId: testUser,
    });
    console.log(`Probe 1 Answer: ${simpleRes.answer.slice(0, 120)}...`);
    assert.ok(simpleRes.answer.length > 0);
    // Simple QA does not create a plan
    assert.equal(simpleRes.plan, undefined);
    console.log(">>> PROBE 1 RESULT: PASS\n");
    passed++;

    // =========================================================================
    // Probe 2: Complex Multi-Hop Analysis with Controlled Plan Execution
    // =========================================================================
    console.log("--- PROBE 2: Complex Relational Analysis (Structured Planning) ---");
    const capturedStatuses: string[] = [];
    const complexQuestion = "Analyze Project Aurora and identify what storage technology it connects to through Kafka.";

    const planRes = await runAgentOrchestrator({
      question: complexQuestion,
      userId: testUser,
      onProgress: (evt) => {
        if (evt.type === "agent_step") {
          capturedStatuses.push(evt.status);
        }
      },
    });

    console.log("\nPlan Metadata:");
    console.log(JSON.stringify(planRes.plan, null, 2));
    console.log("\nSynthesized Answer:");
    console.log(planRes.answer);

    assert.ok(planRes.plan);
    assert.equal(planRes.plan.status, "completed");
    assert.ok(planRes.plan.stepsTotal >= 2);
    assert.ok(planRes.answer.toLowerCase().includes("rocksdb"));
    console.log(">>> PROBE 2 RESULT: PASS\n");
    passed++;

    // =========================================================================
    // Probe 3: SSE Operational Statuses
    // =========================================================================
    console.log("--- PROBE 3: SSE Operational Status Streaming ---");
    console.log("Captured Statuses:", capturedStatuses);
    assert.ok(capturedStatuses.length >= 2);
    const hasUnderstandingOrPlan = capturedStatuses.some(
      (s) => s.includes("plan") || s.includes("task") || s.includes("Searching") || s.includes("Preparing")
    );
    assert.equal(hasUnderstandingOrPlan, true);
    console.log(">>> PROBE 3 RESULT: PASS\n");
    passed++;

    // =========================================================================
    // Probe 4: AgentRun Plan Persistence
    // =========================================================================
    console.log("--- PROBE 4: AgentRun Plan Persistence ---");
    const run = await AgentRun.create({
      userId: testUser,
      correlationId: `run_${Date.now()}`,
      originalQuestion: complexQuestion,
      status: "completed",
      startedAt: new Date(),
      completedAt: new Date(),
      iterations: planRes.steps.length,
      steps: [],
      sources: planRes.sources,
      plan: planRes.plan,
      finalAnswer: planRes.answer,
    });

    const persistedRun = await AgentRun.findById(run._id).lean();
    assert.ok(persistedRun?.plan);
    assert.equal(persistedRun.plan.status, "completed");
    assert.equal(persistedRun.plan.planId, planRes.plan.planId);
    console.log(">>> PROBE 4 RESULT: PASS\n");
    passed++;

    // =========================================================================
    // Probe 5: Client Cancellation Handling
    // =========================================================================
    console.log("--- PROBE 5: Cancellation Handling ---");
    const cancelController = new AbortController();
    cancelController.abort();

    let threwAbort = false;
    try {
      await runAgentOrchestrator({
        question: "Perform massive cross-system research across all files",
        userId: testUser,
        signal: cancelController.signal,
      });
    } catch (err: any) {
      threwAbort = true;
      assert.equal(err.code, "CLIENT_ABORTED");
    }
    assert.equal(threwAbort, true);
    console.log(">>> PROBE 5 RESULT: PASS\n");
    passed++;

  } catch (err: any) {
    if (err?.message?.includes("429") || err?.message?.includes("rate limit") || err?.code === "RATE_LIMIT_EXCEEDED") {
      console.warn("\n[Phase 9 Live] Rate limit encountered from Groq. Halting live suite as instructed.");
      console.log("RESULT: BLOCKED_BY_RATE_LIMIT");
      process.exit(0);
    }
    console.error("\n[Phase 9 Live] Unexpected failure:", err);
    failed++;
  } finally {
    // Cleanup
    console.log(`\nCleanup: Removing test data for "${testUser}"...`);
    await Item.deleteMany({ userId: testUser });
    await Chunk.deleteMany({ userId: testUser });
    await KnowledgeEntity.deleteMany({ userId: testUser });
    await KnowledgeRelation.deleteMany({ userId: testUser });
    await Memory.deleteMany({ userId: testUser });
    await AgentRun.deleteMany({ userId: testUser });
  }

  console.log("\n================================================================================");
  console.log(`   PHASE 9 LIVE SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log("================================================================================\n");

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runPhase9LiveTests().catch((err) => {
  console.error("Live test suite fatal error:", err);
  process.exit(1);
});
