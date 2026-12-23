import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import KnowledgeEntity from "../models/knowledgeEntity.model.js";
import KnowledgeRelation from "../models/knowledgeRelation.model.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import { normalizeEntityName } from "../services/knowledgeGraph/graphEntityResolver.js";
import { searchKnowledgeGraph } from "../services/knowledgeGraph/graphSearchService.js";

async function runPhase8Live() {
  console.log("================================================================================");
  console.log("   PHASE 8 LIVE TEST: MULTI-HOP KNOWLEDGE GRAPH RETRIEVAL & AGENT INTEGRATION");
  console.log("================================================================================\n");

  await dbConnect();

  const testUserId = `phase8_live_user_${Date.now()}`;
  const attackerUserId = `phase8_attacker_${Date.now()}`;

  let doc1: any;
  let doc2: any;
  let chunk1: any;
  let chunk2: any;

  try {
    // 1. Seed cross-document knowledge notes
    console.log("1. Seeding cross-document knowledge notes...");

    doc1 = await Item.create({
      userId: testUserId,
      title: "Project Aurora Architecture Overview",
      type: "note",
      text: "Project Aurora is an enterprise stream-processing framework built on Apache Kafka 2.8. It handles real-time partition routing.",
    });

    chunk1 = await Chunk.create({
      userId: testUserId,
      itemId: doc1._id,
      chunkIndex: 0,
      text: "Project Aurora is an enterprise stream-processing framework built on Apache Kafka 2.8. It handles real-time partition routing.",
    });

    doc2 = await Item.create({
      userId: testUserId,
      title: "Kafka Storage Engine Specification",
      type: "note",
      text: "Apache Kafka connects to RocksDB for high-performance persistent local state stores and partitioned key-value aggregations.",
    });

    chunk2 = await Chunk.create({
      userId: testUserId,
      itemId: doc2._id,
      chunkIndex: 0,
      text: "Apache Kafka connects to RocksDB for high-performance persistent local state stores and partitioned key-value aggregations.",
    });

    console.log("   Documents and chunks seeded successfully.\n");

    // 2. Seed Knowledge Graph entities and relations representing the 2-hop chain
    console.log("2. Seeding Knowledge Graph entities and relationships (Aurora -> Kafka -> RocksDB)...");

    const auroraEnt = await KnowledgeEntity.create({
      userId: testUserId,
      canonicalName: "Project Aurora",
      normalizedName: normalizeEntityName("Project Aurora"),
      entityType: "project",
      sourceRefs: [{ itemId: doc1._id, chunkId: chunk1._id, extractedAt: new Date() }],
    });

    const kafkaEnt = await KnowledgeEntity.create({
      userId: testUserId,
      canonicalName: "Apache Kafka",
      normalizedName: normalizeEntityName("Apache Kafka"),
      entityType: "technology",
      aliases: ["Kafka"],
      sourceRefs: [
        { itemId: doc1._id, chunkId: chunk1._id, extractedAt: new Date() },
        { itemId: doc2._id, chunkId: chunk2._id, extractedAt: new Date() },
      ],
    });

    const rocksEnt = await KnowledgeEntity.create({
      userId: testUserId,
      canonicalName: "RocksDB",
      normalizedName: normalizeEntityName("RocksDB"),
      entityType: "database",
      sourceRefs: [{ itemId: doc2._id, chunkId: chunk2._id, extractedAt: new Date() }],
    });

    await KnowledgeRelation.create({
      userId: testUserId,
      subjectEntityId: auroraEnt._id,
      predicate: "uses",
      objectEntityId: kafkaEnt._id,
      confidence: 0.98,
      sourceRefs: [{ itemId: doc1._id, chunkId: chunk1._id, extractedAt: new Date() }],
    });

    await KnowledgeRelation.create({
      userId: testUserId,
      subjectEntityId: kafkaEnt._id,
      predicate: "uses",
      objectEntityId: rocksEnt._id,
      confidence: 0.96,
      sourceRefs: [{ itemId: doc2._id, chunkId: chunk2._id, extractedAt: new Date() }],
    });

    console.log("   Knowledge Graph chain created: Project Aurora --[uses]--> Apache Kafka --[uses]--> RocksDB\n");

    // 3. Direct Graph Query Test
    console.log("3. Testing direct Knowledge Graph search...");
    const directSearchResult = await searchKnowledgeGraph({
      userId: testUserId,
      query: "Project Aurora",
      target: "RocksDB",
      maxHops: 2,
    });

    assert.ok(directSearchResult.entities.length >= 3, "Must resolve all 3 entities");
    assert.ok(directSearchResult.paths.length >= 1, "Must discover connecting path");
    assert.ok(directSearchResult.supportingChunks.length >= 2, "Must resolve both supporting chunks");
    console.log(`   Direct Graph Paths Found: ${directSearchResult.paths.join(" | ")}`);
    console.log("   Direct Graph Query: PASS\n");

    // 4. Cross-Tenant Isolation Test
    console.log("4. Testing tenant isolation...");
    const attackerSearchResult = await searchKnowledgeGraph({
      userId: attackerUserId,
      query: "Project Aurora",
      maxHops: 2,
    });
    assert.equal(attackerSearchResult.entities.length, 0, "Attacker must receive 0 entities");
    assert.equal(attackerSearchResult.relations.length, 0, "Attacker must receive 0 relations");
    console.log("   Tenant Isolation: PASS\n");

    // 5. Full Agent Multi-Hop Query Execution
    console.log("5. Executing live Agent Multi-Hop Query...");
    console.log('   Question: "What storage technology is connected to Project Aurora through Kafka?"\n');

    const agentResponse = await runAgentOrchestrator({
      userId: testUserId,
      question: "What storage technology is connected to Project Aurora through Kafka?",
    });

    console.log("\n================================================================================");
    console.log("   AGENT ORCHESTRATION RESULT");
    console.log("================================================================================");
    const toolsUsed = agentResponse.steps.map((s) => s.tool);
    console.log(`Tools Invoked : ${toolsUsed.join(" -> ")}`);
    console.log(`Total Steps   : ${agentResponse.steps.length}`);
    console.log(`Sources Count : ${agentResponse.sources.length}`);
    console.log(
      `Source Titles : ${agentResponse.sources.map((s) => `"${s.title}" (${s.type || "knowledge"})`).join(", ")}`
    );
    console.log("\nSynthesized Answer:\n");
    console.log(agentResponse.answer);
    console.log("\n--------------------------------------------------------------------------------");

    // Assertions
    assert.ok(
      toolsUsed.includes("search_knowledge_graph") || toolsUsed.includes("search_knowledge"),
      "Agent must use knowledge retrieval tools"
    );
    assert.ok(
      agentResponse.answer.toLowerCase().includes("rocksdb"),
      "Agent answer must identify RocksDB as the storage technology"
    );
    assert.ok(
      agentResponse.answer.toLowerCase().includes("kafka") || agentResponse.answer.toLowerCase().includes("aurora"),
      "Agent answer must articulate the connecting components"
    );

    console.log("\n>>> PHASE 8 LIVE TEST RESULT: PASS <<<");
  } catch (err: any) {
    if (err?.statusCode === 429 || err?.message?.includes("429") || err?.message?.includes("rate limit")) {
      console.error("\n>>> PHASE 8 LIVE TEST RESULT: BLOCKED_BY_RATE_LIMIT <<<");
      console.error("Provider rate limit encountered:", err.message);
      process.exit(0);
    }
    console.error("\n>>> PHASE 8 LIVE TEST RESULT: FAIL <<<");
    console.error(err);
    process.exit(1);
  } finally {
    // Cleanup
    await KnowledgeRelation.deleteMany({ userId: { $in: [testUserId, attackerUserId] } });
    await KnowledgeEntity.deleteMany({ userId: { $in: [testUserId, attackerUserId] } });
    await Item.deleteMany({ userId: { $in: [testUserId, attackerUserId] } });
    await Chunk.deleteMany({ userId: { $in: [testUserId, attackerUserId] } });
    console.log(`\nCleanup: Removed test data for "${testUserId}".`);
  }
}

runPhase8Live()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
