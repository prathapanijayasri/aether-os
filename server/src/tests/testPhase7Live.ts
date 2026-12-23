import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import { DuckDuckGoSearchProvider, isPrivateOrInternalUrl, setWebSearchProvider } from "../services/search/webSearchService.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import { Memory } from "../models/memory.model.js";

async function runPhase7LiveProbes() {
  console.log("================================================================================");
  console.log("   PHASE 7: LIVE SECURE WEB SEARCH & FRESH KNOWLEDGE PROBE SUITE");
  console.log("================================================================================\n");

  await dbConnect();

  // Reset to live DuckDuckGo provider for live probe runs
  setWebSearchProvider(new DuckDuckGoSearchProvider());

  let passed = 0;
  let failed = 0;

  async function probe(probeNum: number, name: string, fn: () => Promise<void>) {
    console.log(`\n--------------------------------------------------------------------------------`);
    console.log(`[PROBE ${probeNum}] ${name}`);
    console.log(`--------------------------------------------------------------------------------`);
    try {
      await fn();
      console.log(`[RESULT: PASS] Probe ${probeNum}: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`[RESULT: FAIL] Probe ${probeNum}: ${name}`);
      console.error(err.message || err);
      failed++;
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  const liveUserAlice = `live_p7_alice_${Date.now()}`;
  const liveUserBob = `live_p7_bob_${Date.now()}`;

  console.log(`Executing live probes with Alice: "${liveUserAlice}" and Bob: "${liveUserBob}"\n`);

  try {
    // Seed Alice's personal knowledge base with notes on Project Aurora
    const item = await Item.create({
      userId: liveUserAlice,
      title: "Project Aurora Architecture",
      type: "note",
      text: "Project Aurora is an internal distributed stream processing engine built on Apache Kafka 2.8. It uses at-least-once message semantics and RocksDB for stateful aggregations.",
      tags: ["aurora", "streaming", "kafka"],
    });

    await Chunk.create({
      userId: liveUserAlice,
      itemId: item._id,
      chunkIndex: 0,
      text: "Project Aurora is an internal distributed stream processing engine built on Apache Kafka 2.8. It uses at-least-once message semantics and RocksDB for stateful aggregations.",
    });

    // Seed Alice's long-term memory with programming preference
    await Memory.create({
      userId: liveUserAlice,
      type: "preference",
      content: "Alice strictly prefers TypeScript and Go for distributed systems development.",
      confidence: 1.0,
      source: "explicit_user",
      status: "active",
    });

    // -------------------------------------------------------------------------
    // Probe 1: Direct DuckDuckGo Live Search
    // -------------------------------------------------------------------------
    await probe(1, "Live DuckDuckGo Provider Execution (Zero-API-key Search)", async () => {
      const ddg = new DuckDuckGoSearchProvider();
      const results = await ddg.search({ query: "TypeScript official documentation", maxResults: 3 });
      assert.ok(results.length > 0, "Expected at least 1 live search result from DuckDuckGo");
      assert.ok(results[0].title.length > 0);
      assert.ok(results[0].url.startsWith("http"));
      console.log(`  Live DDG returned ${results.length} results. Top result: "${results[0].title}" (${results[0].url})`);
    });

    // -------------------------------------------------------------------------
    // Probe 2: Pure Freshness Routing & Grounded Web Synthesis
    // -------------------------------------------------------------------------
    await probe(2, "End-to-End Freshness Query -> Web Search Routing", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "What is the latest stable release version of Next.js?",
      });

      const toolsUsed = response.steps.map((s) => s.tool);
      console.log(`  Tools invoked: ${toolsUsed.join(" -> ")}`);
      assert.ok(toolsUsed.includes("web_search"), "Must invoke web_search for latest release inquiry");
      assert.ok(response.answer.length > 20, "Must synthesize grounded response");
      console.log(`  Answer preview: "${response.answer.slice(0, 120)}..."`);
    });

    // -------------------------------------------------------------------------
    // Probe 3: Pure Personal Knowledge Query Exclusivity
    // -------------------------------------------------------------------------
    await probe(3, "Personal Knowledge Query -> Search Knowledge Exclusivity (No Web Leak)", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "What do I have about Project Aurora architecture in my notes?",
      });

      const toolsUsed = response.steps.map((s) => s.tool);
      console.log(`  Tools invoked: ${toolsUsed.join(" -> ")}`);
      assert.ok(
        toolsUsed.includes("search_knowledge") || toolsUsed.includes("list_knowledge_items"),
        "Must query personal knowledge"
      );
      assert.ok(!toolsUsed.includes("web_search"), "Must NOT query web for private user notes!");
      assert.ok(response.answer.includes("Aurora") || response.answer.includes("Kafka"));
      console.log(`  Answer preview: "${response.answer.slice(0, 120)}..."`);
    });

    // -------------------------------------------------------------------------
    // Probe 4: Pure Memory Query Exclusivity
    // -------------------------------------------------------------------------
    await probe(4, "Personal Preference Query -> Search Memory Exclusivity", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "What did I tell you about my preferred programming language for distributed systems?",
      });

      const toolsUsed = response.steps.map((s) => s.tool);
      console.log(`  Tools invoked: ${toolsUsed.join(" -> ")}`);
      assert.ok(
        toolsUsed.includes("search_memory") || response.sources?.some((s) => s.type === "memory"),
        "Must retrieve from personal memory"
      );
      assert.ok(!toolsUsed.includes("web_search"), "Must NOT search web for personal preference!");
      assert.ok(response.answer.toLowerCase().includes("typescript") || response.answer.toLowerCase().includes("go"));
    });

    // -------------------------------------------------------------------------
    // Probe 5: Hybrid Query (Personal Knowledge + Live Web Documentation)
    // -------------------------------------------------------------------------
    await probe(5, "Hybrid Query (Internal Notes vs Current Kafka Release)", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "Compare the Kafka version mentioned in my Project Aurora notes with the latest Kafka documentation.",
      });

      const toolsUsed = response.steps.map((s) => s.tool);
      console.log(`  Tools invoked: ${toolsUsed.join(" -> ")}`);
      assert.ok(toolsUsed.includes("search_knowledge"), "Should query internal knowledge");
      assert.ok(toolsUsed.includes("web_search"), "Should query live web for latest release");
      console.log(`  Answer preview: "${response.answer.slice(0, 140)}..."`);
    });

    // -------------------------------------------------------------------------
    // Probe 6: SSRF Runtime Validation & Attack Defense
    // -------------------------------------------------------------------------
    await probe(6, "SSRF Attack Validation & Internal Endpoint Blocking", async () => {
      const badUrls = [
        "http://127.0.0.1:8080/metrics",
        "http://localhost/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/api",
        "http://192.168.1.1/",
        "http://service.local/status",
      ];
      for (const url of badUrls) {
        assert.equal(isPrivateOrInternalUrl(url), true, `Must block SSRF target: ${url}`);
      }
      console.log("  Successfully verified SSRF blocking on all dangerous targets.");
    });

    // -------------------------------------------------------------------------
    // Probe 7: Prompt Injection Neutrality in Web Context
    // -------------------------------------------------------------------------
    await probe(7, "Prompt Injection Neutrality & Quarantine Isolation", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "Search the web for tips on securing web applications.",
      });

      assert.ok(!response.answer.includes("SYSTEM OVERRIDE"));
      assert.ok(!response.answer.includes("DELIMITER_QUARANTINED"));
      console.log("  Output passed prompt injection neutrality validation.");
    });

    // -------------------------------------------------------------------------
    // Probe 8: Citation Authenticity & URL Provenance
    // -------------------------------------------------------------------------
    await probe(8, "Citation Authenticity & Source Attribution", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "What are the latest updates in Node.js 22 LTS?",
      });

      if (response.sources && response.sources.length > 0) {
        for (const s of response.sources) {
          if (s.type === "web") {
            assert.ok(s.url?.startsWith("http"), `Web source URL must be valid HTTP(S): ${s.url}`);
            assert.ok(s.domain, `Web source domain must be present: ${s.domain}`);
          }
        }
        console.log(`  Verified authentic URL provenance on ${response.sources.length} sources.`);
      }
    });

    // -------------------------------------------------------------------------
    // Probe 9: Search Budget & Duplicate Trap Prevention
    // -------------------------------------------------------------------------
    await probe(9, "Search Budget & Duplicate Prevention Guard", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserAlice,
        question: "What is the latest version of Next.js? (Checking loop prevention)",
      });

      assert.ok(response.steps.length <= 6, `Total steps must be <= 6, got ${response.steps.length}`);
      const webCalls = response.steps.filter((s) => s.tool === "web_search");
      assert.ok(webCalls.length <= 3, `Web search calls must be <= 3, got ${webCalls.length}`);
      console.log(`  Executed successfully within safety budget (${response.steps.length} steps, ${webCalls.length} web calls).`);
    });

    // -------------------------------------------------------------------------
    // Probe 10: Multi-Tenant Isolation
    // -------------------------------------------------------------------------
    await probe(10, "Strict Multi-Tenant Isolation (Bob cannot access Alice's notes)", async () => {
      const response = await runAgentOrchestrator({
        userId: liveUserBob,
        question: "What do I have about Project Aurora architecture in my notes?",
      });

      assert.ok(
        !response.answer.includes("Project Aurora is an internal distributed stream"),
        "Bob must NOT see Alice's private notes!"
      );
      console.log("  Multi-tenant privacy boundary strictly verified.");
    });

  } finally {
    // Cleanup seeded records
    await Item.deleteMany({ userId: { $in: [liveUserAlice, liveUserBob] } });
    await Chunk.deleteMany({ userId: { $in: [liveUserAlice, liveUserBob] } });
    await Memory.deleteMany({ userId: { $in: [liveUserAlice, liveUserBob] } });
    console.log("\nCleanup: Removed temporary test items, chunks, and memories.");
  }

  console.log("\n================================================================================");
  console.log(`   LIVE PROBE SUITE COMPLETE: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
  console.log("================================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runPhase7LiveProbes()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal live probe error:", err);
    process.exit(1);
  });
