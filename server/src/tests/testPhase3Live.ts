import "dotenv/config";
import { complete, completeJson, getLLMTelemetry, resetLLMTelemetry } from "../services/ai/llmClient.js";

async function main() {
  console.log("=== Testing Phase 3 Centralized LLM Client Live Tasks ===");
  resetLLMTelemetry();

  // 1. Task: query_rewrite
  console.log("\n1. Testing query_rewrite...");
  const rewriteResp = await complete({
    task: "query_rewrite",
    messages: [
      { role: "system", content: "Rewrite follow-up question to be standalone." },
      { role: "user", content: "Context: Discussing Kafka partitions.\nFollow-up: What are their advantages?" },
    ],
    maxTokens: 50,
  });
  console.log("  Output:", rewriteResp.text);
  console.log(`  Model: ${rewriteResp.model}, Latency: ${rewriteResp.latencyMs}ms, Tokens: ${rewriteResp.usage.totalTokens}`);

  // 2. Task: agent_decision (JSON)
  console.log("\n2. Testing agent_decision (JSON)...");
  const decisionResp = await completeJson<{ thought: string; tool: string; input: string }>({
    task: "agent_decision",
    messages: [
      { role: "system", content: "You are an agent reasoning core. Output JSON with { thought, tool, input }." },
      { role: "user", content: "User asked: What is the primary data structure in RocksDB? Decide next action." },
    ],
    maxTokens: 150,
  });
  console.log("  Parsed Decision:", decisionResp.data);
  console.log(`  Model: ${decisionResp.response.model}, Latency: ${decisionResp.response.latencyMs}ms`);

  // 3. Task: rag_answer
  console.log("\n3. Testing rag_answer...");
  const ragResp = await complete({
    task: "rag_answer",
    messages: [
      { role: "system", content: "Answer factually based on context: RocksDB uses Log-Structured Merge (LSM) trees." },
      { role: "user", content: "What data structure does RocksDB use?" },
    ],
    maxTokens: 100,
  });
  console.log("  Answer:", ragResp.text);
  console.log(`  Model: ${ragResp.model}, Latency: ${ragResp.latencyMs}ms, Tokens: ${ragResp.usage.totalTokens}`);

  // 4. Task: evidence_evaluation (JSON)
  console.log("\n4. Testing evidence_evaluation (JSON)...");
  const evalResp = await completeJson<{ sufficient: boolean; evidenceQuality: string; reason: string }>({
    task: "evidence_evaluation",
    messages: [
      { role: "system", content: "Evaluate evidence sufficiency. Output JSON { sufficient, evidenceQuality, reason }." },
      { role: "user", content: "Question: Kafka throughput.\nEvidence: Kafka handles millions of messages per second with sequential disk I/O." },
    ],
    maxTokens: 150,
  });
  console.log("  Parsed Evaluation:", evalResp.data);
  console.log(`  Model: ${evalResp.response.model}, Latency: ${evalResp.response.latencyMs}ms`);

  // Check cumulative telemetry
  const telemetry = getLLMTelemetry();
  console.log("\n=== Cumulative Telemetry ===");
  console.log("Total Calls:", telemetry.totalLlmCalls);
  console.log("Avg Latency:", telemetry.avgLatencyMs, "ms");
  console.log("P95 Latency:", telemetry.p95LatencyMs, "ms");
  console.log("Total Tokens:", telemetry.totalTokens);
  console.log("Estimated Cost USD:", telemetry.estimatedCostUsd);

  console.log("\nALL LIVE TASKS VERIFIED SUCCESSFULLY!");
  process.exit(0);
}

main().catch((err) => {
  console.error("Live test failed:", err);
  process.exit(1);
});
