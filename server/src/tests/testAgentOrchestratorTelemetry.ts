import "dotenv/config";
import dbConnect from "../config/db.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import mongoose from "mongoose";

async function main() {
  console.log("=== Testing Agent Orchestrator with Telemetry ===");
  await dbConnect();

  const response = await runAgentOrchestrator({
    question: "What is Kafka's architecture?",
    userId: "user_eval_001",
  });

  console.log("\n=== Agent Result ===");
  console.log("Answer preview:", response.answer.slice(0, 120));
  console.log("Steps taken:", response.steps.length);
  console.log("Telemetry returned:", response.telemetry);

  if (!response.telemetry) {
    throw new Error("Missing telemetry in AgentResponse!");
  }
  if (response.telemetry.totalLlmCalls < 1) {
    throw new Error("Telemetry totalLlmCalls should be >= 1!");
  }

  console.log("\nAGENT TELEMETRY VERIFIED SUCCESSFULLY!");
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("Agent telemetry test failed:", err);
  await mongoose.disconnect();
  process.exit(1);
});
