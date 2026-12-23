import mongoose from "mongoose";
import "dotenv/config";
import { runFullEvaluation } from "./runner.js";

async function main() {
  if (process.argv.includes("--deterministic") || process.env.EVAL_MODE === "deterministic") {
    process.env.EVAL_DETERMINISTIC = "true";
    console.log("[AetherOS Eval] Deterministic fast mode enabled (offline LLM heuristics).\n");
  }
  try {
    const report = await runFullEvaluation();
    await mongoose.disconnect();

    if (!report.overallPassed) {
      console.warn("\n[AetherOS Eval] Evaluation completed with failed test cases. See failure details above.");
      process.exit(1);
    } else {
      console.log("\n[AetherOS Eval] All evaluations PASSED successfully.");
      process.exit(0);
    }
  } catch (err: any) {
    console.error("\n[AetherOS Eval] Evaluation execution encountered an unhandled error:\n", err);
    try {
      await mongoose.disconnect();
    } catch {}
    process.exit(1);
  }
}

main();
