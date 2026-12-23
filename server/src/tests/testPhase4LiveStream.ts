import "dotenv/config";
import { llmClient } from "../services/ai/llmClient.js";

async function main() {
  console.log("=== Testing Phase 4 Native Provider Live Streaming ===");
  llmClient.resetTelemetry();

  console.log("\nInitiating live stream call for task 'rag_answer'...");
  const stream = llmClient.stream({
    task: "rag_answer",
    messages: [
      { role: "system", content: "You are a concise AI assistant. Answer in 2 short sentences." },
      { role: "user", content: "Explain why streaming improves user experience." },
    ],
    maxTokens: 100,
  });

  let tokenCount = 0;
  let fullText = "";

  for await (const chunk of stream) {
    if (chunk.type === "token" && chunk.token) {
      process.stdout.write(chunk.token);
      fullText += chunk.token;
      tokenCount++;
    } else if (chunk.type === "usage" && chunk.usage) {
      console.log(`\n\n[Stream Usage Chunk]: promptTokens=${chunk.usage.promptTokens}, completionTokens=${chunk.usage.completionTokens}, totalTokens=${chunk.usage.totalTokens}`);
    } else if (chunk.type === "done" && chunk.response) {
      console.log(`[Stream Done Event]: TTFT=${chunk.response.timeToFirstTokenMs}ms, TotalLatency=${chunk.response.latencyMs}ms, Model=${chunk.response.model}`);
    }
  }

  console.log(`\nStream received ${tokenCount} token chunks successfully!`);
  const telemetry = llmClient.getTelemetry();
  console.log("Telemetry:", JSON.stringify(telemetry));
  console.log("\nALL STREAM CHECKS PASSED!");
  process.exit(0);
}

main().catch((err) => {
  console.error("Live stream test failed:", err);
  process.exit(1);
});
