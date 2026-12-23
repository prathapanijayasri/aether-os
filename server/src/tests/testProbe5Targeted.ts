import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import { DuckDuckGoSearchProvider, setWebSearchProvider } from "../services/search/webSearchService.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";

async function runTargetedProbe5() {
  console.log("================================================================================");
  console.log("   TARGETED PROBE 5: HYBRID QUERY (INTERNAL NOTES VS LIVE WEB DOCS)");
  console.log("================================================================================\n");

  await dbConnect();

  // Configure live DuckDuckGo provider
  setWebSearchProvider(new DuckDuckGoSearchProvider());

  const testUserId = `probe5_user_${Date.now()}`;
  console.log(`Seeding knowledge notes for user: "${testUserId}"...`);

  let seededItem: any = null;
  try {
    seededItem = await Item.create({
      userId: testUserId,
      title: "Project Aurora Architecture",
      type: "note",
      text: "Project Aurora is an internal distributed stream processing engine built on Apache Kafka 2.8. It uses at-least-once message semantics and RocksDB for stateful aggregations.",
      tags: ["aurora", "streaming", "kafka"],
    });

    await Chunk.create({
      userId: testUserId,
      itemId: seededItem._id,
      chunkIndex: 0,
      text: "Project Aurora is an internal distributed stream processing engine built on Apache Kafka 2.8. It uses at-least-once message semantics and RocksDB for stateful aggregations.",
    });

    console.log("Seeded note: Kafka 2.8 architecture note created.\n");

    console.log("Executing hybrid query through ReAct Agent Orchestrator...");
    const response = await runAgentOrchestrator({
      userId: testUserId,
      question: "Compare the Kafka version mentioned in my Project Aurora notes with the latest Kafka documentation.",
    });

    console.log("\n================================================================================");
    console.log("   ORCHESTRATION RESULT");
    console.log("================================================================================");
    const toolsUsed = response.steps.map((s) => s.tool);
    console.log(`Tools Invoked : ${toolsUsed.join(" -> ")}`);
    console.log(`Total Steps   : ${response.steps.length}`);
    console.log(`Sources Count : ${response.sources?.length || 0}`);
    if (response.sources && response.sources.length > 0) {
      console.log("Source Types  :", response.sources.map((s) => `${s.type || "knowledge"}: "${s.title}"`));
    }
    console.log("\nSynthesized Answer:\n");
    console.log(response.answer);
    console.log("\n--------------------------------------------------------------------------------");

    // Validation checks
    assert.ok(toolsUsed.includes("search_knowledge"), "Must query personal knowledge base");
    assert.ok(toolsUsed.includes("web_search"), "Must query live web documentation");
    assert.ok(
      response.answer.includes("2.8") || response.answer.includes("Aurora"),
      "Must reference the internal version (Kafka 2.8 / Aurora) from notes"
    );

    const hasWebSource = response.sources?.some((s) => s.type === "web");
    assert.ok(hasWebSource, "Must preserve web source attribution");

    console.log("\n>>> TARGETED PROBE 5 RESULT: PASS <<<");
  } catch (err: any) {
    if (err?.statusCode === 429 || err?.message?.includes("429") || err?.message?.includes("rate limit")) {
      console.error("\n>>> TARGETED PROBE 5 RESULT: BLOCKED_BY_RATE_LIMIT <<<");
      console.error("Provider rate limit encountered:", err.message);
      process.exit(0);
    }
    console.error("\n>>> TARGETED PROBE 5 RESULT: FAIL <<<");
    console.error(err);
    process.exit(1);
  } finally {
    if (seededItem) {
      await Item.deleteMany({ userId: testUserId });
      await Chunk.deleteMany({ userId: testUserId });
      console.log(`\nCleanup: Removed test items and chunks for "${testUserId}".`);
    }
  }
}

runTargetedProbe5()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
