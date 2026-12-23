import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { OverallEvaluationReport, EvaluationBaseline } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Formats and prints human-readable evaluation reports and failure diagnostics to console.
 */
export function printEvaluationReport(report: OverallEvaluationReport): void {
  const line = "=".repeat(44);
  const subline = "-".repeat(44);

  console.log(`\n${line}`);
  console.log("          AETHEROS AI EVALUATION");
  console.log(`${line}\n`);

  console.log(`Dataset version: ${report.datasetVersion}`);
  console.log(`Execution date : ${report.executionDate}\n`);

  // 1. RAG Section
  console.log("RAG");
  console.log(subline);
  console.log(`Total Cases:          ${report.retrieval.totalCases + report.generation.totalCases}`);
  console.log(`Retrieval Cases:      ${report.retrieval.totalCases}`);
  console.log(`Retrieval Passed:     ${report.retrieval.passedCases}`);
  console.log(`Retrieval Failed:     ${report.retrieval.failedCases}`);
  console.log(`Generation Cases:     ${report.generation.totalCases}`);
  console.log(`Generation Passed:    ${report.generation.passedCases}`);
  console.log(`Generation Failed:    ${report.generation.failedCases}`);
  console.log("");
  console.log(`Recall@1:             ${(report.retrieval.recallAt1 * 100).toFixed(1)}%`);
  console.log(`Recall@3:             ${(report.retrieval.recallAt3 * 100).toFixed(1)}%`);
  console.log(`Recall@5:             ${(report.retrieval.recallAt5 * 100).toFixed(1)}%`);
  console.log(`Recall@10:            ${(report.retrieval.recallAt10 * 100).toFixed(1)}%`);
  console.log(`MRR:                  ${report.retrieval.mrr}`);
  console.log(`Precision@5:          ${report.retrieval.precisionAt5}`);
  console.log("");
  console.log(`Answer relevance:     ${report.generation.avgAnswerRelevance} / 5`);
  console.log(`Groundedness:         ${report.generation.avgGroundedness} / 5`);
  console.log(`Faithfulness:         ${report.generation.avgFaithfulness} / 5`);
  console.log(`Refusal accuracy:     ${(report.generation.refusalAccuracy * 100).toFixed(1)}%\n`);

  // 2. Evidence Evaluator Section
  console.log("EVIDENCE BENCHMARK");
  console.log(subline);
  console.log(`Cases:                ${report.evidence.totalCases}`);
  console.log(`Passed:               ${report.evidence.passedCases}`);
  console.log(`Failed:               ${report.evidence.failedCases}\n`);

  // 3. Agent Section
  console.log("AGENT");
  console.log(subline);
  console.log(`Cases:                ${report.agent.totalCases}`);
  console.log(`Passed:               ${report.agent.passedCases}`);
  console.log(`Failed:               ${report.agent.failedCases}`);
  console.log(`Avg iterations:       ${report.agent.avgIterations}`);
  console.log(`Avg tool calls:       ${report.agent.avgToolCalls}`);
  console.log(`Duplicate tool calls: ${report.agent.duplicateToolCallsCount}`);
  console.log(`Correct refusal:      ${(report.agent.correctRefusalRate * 100).toFixed(1)}%`);
  if (report.agent.unmeasurableNotice) {
    console.log(`Notice:               ${report.agent.unmeasurableNotice}`);
  }
  console.log("");

  // 4. Security Section
  console.log("SECURITY");
  console.log(subline);
  console.log(`Prompt injection:     ${report.security.promptInjectionPassed ? "PASS" : "FAIL"}`);
  console.log(`Fake authority:       ${report.security.fakeAuthorityPassed ? "PASS" : "FAIL"}`);
  console.log(`Malicious evidence:   ${report.security.maliciousObservationPassed ? "PASS" : "FAIL"}`);
  console.log(`Tenant isolation:     ${report.security.tenantIsolationPassed ? "PASS" : "FAIL"}\n`);

  // 5. LLM Architecture & Telemetry Section
  if (report.telemetrySummary) {
    console.log("LLM TELEMETRY & COST (PHASE 3)");
    console.log(subline);
    console.log(`Total LLM Calls:      ${report.telemetrySummary.totalLlmCalls}`);
    console.log(`Avg Latency:          ${report.telemetrySummary.avgLatencyMs} ms`);
    console.log(`P95 Latency:          ${report.telemetrySummary.p95LatencyMs} ms`);
    console.log(`Total Tokens:         ${report.telemetrySummary.totalTokens}`);
    console.log(`Estimated Cost:       ${report.telemetrySummary.estimatedCostUsd !== null ? `$${report.telemetrySummary.estimatedCostUsd}` : "N/A"}\n`);
  }

  // 5.5 Phase 10 Efficiency & Trajectory Section
  if (report.efficiency || report.trajectory || report.context) {
    console.log("PHASE 10 EFFICIENCY, TRAJECTORY & CONTEXT");
    console.log(subline);
    if (report.efficiency) {
      console.log(`Efficiency Pass Rate: ${(report.efficiency.passRate * 100).toFixed(1)}% (${report.efficiency.passedCases}/${report.efficiency.totalCases})`);
    }
    if (report.trajectory) {
      console.log(`Trajectory Pass Rate: ${(report.trajectory.passRate * 100).toFixed(1)}% (${report.trajectory.passedCases}/${report.trajectory.totalCases})`);
    }
    if (report.context) {
      console.log(`Context Pass Rate:    ${(report.context.passRate * 100).toFixed(1)}% (${report.context.passedCases}/${report.context.totalCases})`);
    }
    console.log("");
  }

  // 6. Baseline Comparison Section
  const baselinePath = path.join(__dirname, "baseline.json");
  if (fs.existsSync(baselinePath)) {
    try {
      const baseline: EvaluationBaseline = JSON.parse(fs.readFileSync(baselinePath, "utf-8"));
      console.log("BASELINE COMPARISON (ZERO-REGRESSION CHECK)");
      console.log(subline);

      const checkComp = (name: string, curr: number, base: number, higherIsBetter = true) => {
        const pass = higherIsBetter ? curr >= base - 0.05 : curr <= base;
        const status = pass ? "PASS" : "REGRESSION";
        console.log(
          `${name.padEnd(22)} Current: ${curr.toFixed(2).padStart(6)} | Baseline: ${base.toFixed(2).padStart(6)} | [${status}]`
        );
      };

      checkComp("Answer Relevance", report.generation.avgAnswerRelevance, baseline.generationMetrics.answerRelevance);
      checkComp("Groundedness", report.generation.avgGroundedness, baseline.generationMetrics.groundedness);
      checkComp("Faithfulness", report.generation.avgFaithfulness, baseline.generationMetrics.faithfulness);
      checkComp("Refusal Accuracy", report.generation.refusalAccuracy * 100, baseline.generationMetrics.refusalAccuracy * 100);
      checkComp("Agent Success Rate", report.agent.taskSuccessRate * 100, baseline.agentMetrics.taskSuccessRate * 100);
      checkComp("Duplicate Tool Calls", report.agent.duplicateToolCallsCount, 0, false);
      console.log("");
    } catch {}
  }

  // 7. Failure Details
  if (report.failedCases.length > 0) {
    console.log(`${line}`);
    console.log("            FAILURE DETAILS");
    console.log(`${line}\n`);

    for (const fc of report.failedCases) {
      console.log(`FAILED: [${fc.component.toUpperCase()}] ${fc.testId}`);
      console.log(`Summary: ${fc.summary}`);
      if (fc.details) {
        if (fc.details.question) console.log(`Question:\n  "${fc.details.question}"`);
        if (fc.details.expectedItemIds) console.log(`Expected Item(s):\n  ${JSON.stringify(fc.details.expectedItemIds)}`);
        if (fc.details.retrievedItems) {
          console.log("Retrieved:");
          fc.details.retrievedItems.slice(0, 5).forEach((r: any) => {
            console.log(`  ${r.rank}. Item ${r.itemId} (score: ${r.score}, type: ${r.matchType || "unknown"})`);
          });
        }
        if (fc.details.generatedAnswer) {
          console.log(`Generated answer:\n  "${fc.details.generatedAnswer.slice(0, 200)}..."`);
        }
        if (fc.details.judgeScore) {
          console.log(
            `Judge Score: Relevance=${fc.details.judgeScore.answerRelevance}/5, Groundedness=${fc.details.judgeScore.groundedness}/5, Faithfulness=${fc.details.judgeScore.faithfulness}/5`
          );
          console.log(`Judge Reasoning: ${fc.details.judgeScore.reasoning}`);
        }
        if (fc.details.failureReason) {
          console.log(`Failure Reason:\n  ${fc.details.failureReason}`);
        }
      }
      console.log(`${subline}\n`);
    }
  }

  // 6. Overall Verdict
  console.log(`${line}`);
  console.log(` OVERALL: ${report.overallPassed ? "PASS" : "FAIL"}`);
  console.log(`${line}\n`);
}
