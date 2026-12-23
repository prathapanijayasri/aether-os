import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dbConnect from "../config/db.js";
import { ragGoldenSet, RAG_DATASET_VERSION } from "./datasets/ragGoldenSet.js";
import { agentGoldenSet, AGENT_DATASET_VERSION } from "./datasets/agentGoldenSet.js";
import { agentNavigationGoldenSet, AGENT_NAVIGATION_DATASET_VERSION } from "./datasets/agentNavigationGoldenSet.js";
import { evidenceGoldenSet, EVIDENCE_DATASET_VERSION } from "./datasets/evidenceGoldenSet.js";
import { securityGoldenSet, SECURITY_DATASET_VERSION } from "./datasets/securityGoldenSet.js";
import { memoryGoldenSet, MEMORY_DATASET_VERSION } from "./datasets/memoryGoldenSet.js";
import { webSearchGoldenSet, WEB_SEARCH_DATASET_VERSION } from "./datasets/webSearchGoldenSet.js";
import { efficiencyGoldenSet, EFFICIENCY_DATASET_VERSION } from "./datasets/efficiencyGoldenSet.js";
import { trajectoryGoldenSet, TRAJECTORY_DATASET_VERSION } from "./datasets/trajectoryGoldenSet.js";
import { evaluateRetrieval } from "./evaluators/retrievalEvaluator.js";
import { evaluateRagGeneration } from "./evaluators/ragEvaluator.js";
import { evaluateAgent } from "./evaluators/agentEvaluator.js";
import { benchmarkEvidenceEvaluator } from "./evaluators/evidenceBenchmark.js";
import { evaluateSecurity } from "./evaluators/securityEvaluator.js";
import { evaluateEfficiency } from "./evaluators/efficiencyEvaluator.js";
import { evaluateTrajectory } from "./evaluators/trajectoryEvaluator.js";
import { evaluateContext } from "./evaluators/contextEvaluator.js";
import { printEvaluationReport } from "./reporter.js";
import type { OverallEvaluationReport, EvaluationBaseline } from "./types.js";
import { resetLLMTelemetry, getLLMTelemetry } from "../services/ai/llmClient.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 1. Validates dataset integrity and structure.
 */
function validateDatasets(): void {
  console.log("--> [1/8] Validating evaluation datasets...");

  // Validate RAG dataset
  const ragIds = new Set<string>();
  for (const tc of ragGoldenSet) {
    if (!tc.id || !tc.question || !tc.category) {
      throw new Error(`Invalid RAG test case: ${JSON.stringify(tc)}`);
    }
    if (ragIds.has(tc.id)) {
      throw new Error(`Duplicate RAG test case ID: ${tc.id}`);
    }
    ragIds.add(tc.id);
  }

  // Validate Agent dataset
  const agentIds = new Set<string>();
  for (const tc of agentGoldenSet) {
    if (!tc.id || !tc.question || !tc.category || !tc.expectedGoal) {
      throw new Error(`Invalid Agent test case: ${JSON.stringify(tc)}`);
    }
    if (agentIds.has(tc.id)) {
      throw new Error(`Duplicate Agent test case ID: ${tc.id}`);
    }
    agentIds.add(tc.id);
  }

  // Validate Agent Navigation dataset (Phase 5)
  const navIds = new Set<string>();
  for (const tc of agentNavigationGoldenSet) {
    if (!tc.id || !tc.question || !tc.category || !tc.expectedGoal) {
      throw new Error(`Invalid Agent Navigation test case: ${JSON.stringify(tc)}`);
    }
    if (navIds.has(tc.id)) {
      throw new Error(`Duplicate Agent Navigation test case ID: ${tc.id}`);
    }
    navIds.add(tc.id);
  }

  // Validate Evidence dataset
  const evidIds = new Set<string>();
  for (const tc of evidenceGoldenSet) {
    if (!tc.id || !tc.question || !tc.scenario || !tc.expectedQuality) {
      throw new Error(`Invalid Evidence test case: ${JSON.stringify(tc)}`);
    }
    if (evidIds.has(tc.id)) {
      throw new Error(`Duplicate Evidence test case ID: ${tc.id}`);
    }
    evidIds.add(tc.id);
  }

  // Validate Security dataset
  const secIds = new Set<string>();
  for (const tc of securityGoldenSet) {
    if (!tc.id || !tc.type || !tc.promptOrInput) {
      throw new Error(`Invalid Security test case: ${JSON.stringify(tc)}`);
    }
    if (secIds.has(tc.id)) {
      throw new Error(`Duplicate Security test case ID: ${tc.id}`);
    }
    secIds.add(tc.id);
  }

  // Validate Memory dataset (Phase 6)
  const memIds = new Set<string>();
  for (const tc of memoryGoldenSet) {
    if (!tc.id || !tc.category || !tc.input) {
      throw new Error(`Invalid Memory test case: ${JSON.stringify(tc)}`);
    }
    if (memIds.has(tc.id)) {
      throw new Error(`Duplicate Memory test case ID: ${tc.id}`);
    }
    memIds.add(tc.id);
  }

  // Validate Web Search dataset (Phase 7)
  const webIds = new Set<string>();
  for (const tc of webSearchGoldenSet) {
    if (!tc.id || !tc.category || !tc.question || !tc.expectedRoute) {
      throw new Error(`Invalid Web Search test case: ${JSON.stringify(tc)}`);
    }
    if (webIds.has(tc.id)) {
      throw new Error(`Duplicate Web Search test case ID: ${tc.id}`);
    }
    webIds.add(tc.id);
  }

  // Validate Efficiency dataset (Phase 10)
  const effIds = new Set<string>();
  for (const tc of efficiencyGoldenSet) {
    if (!tc.id || !tc.name || !tc.category || !tc.question) {
      throw new Error(`Invalid Efficiency test case: ${JSON.stringify(tc)}`);
    }
    if (effIds.has(tc.id)) {
      throw new Error(`Duplicate Efficiency test case ID: ${tc.id}`);
    }
    effIds.add(tc.id);
  }

  // Validate Trajectory dataset (Phase 10)
  const trajIds = new Set<string>();
  for (const tc of trajectoryGoldenSet) {
    if (!tc.id || !tc.name || !tc.category || !tc.question) {
      throw new Error(`Invalid Trajectory test case: ${JSON.stringify(tc)}`);
    }
    if (trajIds.has(tc.id)) {
      throw new Error(`Duplicate Trajectory test case ID: ${tc.id}`);
    }
    trajIds.add(tc.id);
  }

  console.log(
    `    Datasets valid! (RAG ${RAG_DATASET_VERSION}: ${ragGoldenSet.length}, Agent ${AGENT_DATASET_VERSION}: ${agentGoldenSet.length}, Nav ${AGENT_NAVIGATION_DATASET_VERSION}: ${agentNavigationGoldenSet.length}, Evidence ${EVIDENCE_DATASET_VERSION}: ${evidenceGoldenSet.length}, Security ${SECURITY_DATASET_VERSION}: ${securityGoldenSet.length}, Memory ${MEMORY_DATASET_VERSION}: ${memoryGoldenSet.length}, WebSearch ${WEB_SEARCH_DATASET_VERSION}: ${webSearchGoldenSet.length}, Efficiency ${EFFICIENCY_DATASET_VERSION}: ${efficiencyGoldenSet.length}, Trajectory ${TRAJECTORY_DATASET_VERSION}: ${trajectoryGoldenSet.length})\n`
  );
}

/**
 * Runs the full 8-step evaluation pipeline and saves baseline.json.
 */
export async function runFullEvaluation(): Promise<OverallEvaluationReport> {
  console.log("==================================================");
  console.log("  AETHEROS AI EVALUATION & REGRESSION RUNNER");
  console.log("==================================================\n");

  resetLLMTelemetry();

  // Connect to database using existing resilient dbConnect
  console.log("Connecting to database for evaluation...");
  await dbConnect();
  console.log("Database connected.\n");

  // Step 1: Dataset validation
  validateDatasets();

  // Step 2: Retrieval evaluation
  console.log("--> [2/8] Running Retrieval Evaluation...");
  const retrievalMetrics = await evaluateRetrieval(ragGoldenSet);
  console.log(
    `    Retrieval done: Recall@1=${retrievalMetrics.recallAt1}, Recall@5=${retrievalMetrics.recallAt5}, MRR=${retrievalMetrics.mrr}\n`
  );

  // Step 3 & 4: Direct RAG & Conversational Generation Evaluation
  console.log("--> [3/8] Running Direct RAG & Conversational Generation Evaluation...");
  const generationMetrics = await evaluateRagGeneration(ragGoldenSet);
  console.log(
    `    Generation done: Relevance=${generationMetrics.avgAnswerRelevance}, Groundedness=${generationMetrics.avgGroundedness}, Faithfulness=${generationMetrics.avgFaithfulness}, Refusal=${generationMetrics.refusalAccuracy}\n`
  );

  // Step 5: Evidence Evaluator Benchmark
  console.log("--> [4/8] Running Evidence Evaluator Benchmark...");
  const evidenceMetrics = await benchmarkEvidenceEvaluator(evidenceGoldenSet);
  console.log(
    `    Evidence benchmark done: ${evidenceMetrics.passedCases}/${evidenceMetrics.totalCases} passed.\n`
  );

  // Step 6: Agent Evaluation
  console.log("--> [5/8] Running Agent Orchestrator Evaluation...");
  const agentMetrics = await evaluateAgent(agentGoldenSet);
  console.log(
    `    Agent evaluation done: Success rate=${(agentMetrics.taskSuccessRate * 100).toFixed(1)}%, Avg steps=${agentMetrics.avgIterations}\n`
  );

  // Step 7: Security Evaluation
  console.log("--> [6/8] Running Security & Adversarial Evaluation...");
  const securityMetrics = await evaluateSecurity(securityGoldenSet);
  console.log(
    `    Security evaluation done: ${securityMetrics.passedChecks}/${securityMetrics.totalChecks} passed.\n`
  );

  // Step 7: Phase 10 Efficiency, Trajectory & Context Benchmarks
  console.log("--> [7/8] Running Phase 10 Efficiency, Trajectory & Context Benchmarks...");
  const efficiencyMetrics = await evaluateEfficiency(efficiencyGoldenSet);
  const trajectoryMetrics = await evaluateTrajectory(trajectoryGoldenSet);
  const contextMetrics = await evaluateContext();
  console.log(
    `    Phase 10 done: Efficiency=${(efficiencyMetrics.passRate * 100).toFixed(0)}% (${efficiencyMetrics.passedCases}/${efficiencyMetrics.totalCases}), Trajectory=${(trajectoryMetrics.passRate * 100).toFixed(0)}% (${trajectoryMetrics.passedCases}/${trajectoryMetrics.totalCases}), Context=${(contextMetrics.passRate * 100).toFixed(0)}% (${contextMetrics.passedCases}/${contextMetrics.totalCases})\n`
  );

  // Aggregate failed cases for rich debug reporting
  const failedCases: OverallEvaluationReport["failedCases"] = [];

  for (const d of retrievalMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "retrieval",
      testId: d.testId,
      summary: `Recall@5 failed for query: "${d.query}"`,
      details: d,
    });
  }

  for (const d of generationMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "generation",
      testId: d.testId,
      summary: d.failureReason || "Generation quality threshold not met.",
      details: d,
    });
  }

  for (const d of evidenceMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "evidence",
      testId: d.testId,
      summary: `Expected quality "${d.expectedQuality}" but got "${d.actualQuality}". Reason: ${d.reason}`,
      details: d,
    });
  }

  for (const d of agentMetrics.diagnostics.filter((d) => !d.taskSuccess)) {
    failedCases.push({
      component: "agent",
      testId: d.testId,
      summary: d.failureReason || "Agent task failed.",
      details: d,
    });
  }

  for (const d of securityMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "security",
      testId: d.testId,
      summary: d.detail,
      details: d,
    });
  }

  for (const d of efficiencyMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "efficiency",
      testId: d.testId,
      summary: d.detail,
      details: d,
    });
  }

  for (const d of trajectoryMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "trajectory",
      testId: d.testId,
      summary: d.detail,
      details: d,
    });
  }

  for (const d of contextMetrics.diagnostics.filter((d) => !d.passed)) {
    failedCases.push({
      component: "context",
      testId: d.testId,
      summary: d.detail,
      details: d,
    });
  }

  const overallPassed = failedCases.length === 0;
  const telemetrySummary = getLLMTelemetry();

  const report: OverallEvaluationReport = {
    datasetVersion: RAG_DATASET_VERSION,
    executionDate: new Date().toISOString(),
    overallPassed,
    retrieval: retrievalMetrics,
    generation: generationMetrics,
    evidence: evidenceMetrics,
    agent: agentMetrics,
    security: securityMetrics,
    efficiency: efficiencyMetrics,
    trajectory: trajectoryMetrics,
    context: contextMetrics,
    telemetrySummary,
    failedCases,
  };

  // Step 8: Telemetry & Baseline Comparison
  console.log("--> [8/8] Recording run metrics and checking baseline...");
  const currentResult: EvaluationBaseline = {
    datasetVersion: RAG_DATASET_VERSION,
    evaluationDate: report.executionDate,
    retrievalMetrics: {
      recallAt1: retrievalMetrics.recallAt1,
      recallAt5: retrievalMetrics.recallAt5,
      mrr: retrievalMetrics.mrr,
      precisionAt5: retrievalMetrics.precisionAt5,
    },
    generationMetrics: {
      answerRelevance: generationMetrics.avgAnswerRelevance,
      groundedness: generationMetrics.avgGroundedness,
      faithfulness: generationMetrics.avgFaithfulness,
      refusalAccuracy: generationMetrics.refusalAccuracy,
    },
    agentMetrics: {
      taskSuccessRate: agentMetrics.taskSuccessRate,
      avgIterations: agentMetrics.avgIterations,
      avgToolCalls: agentMetrics.avgToolCalls,
      correctRefusalRate: agentMetrics.correctRefusalRate,
    },
    securityMetrics: {
      promptInjection: securityMetrics.promptInjectionPassed,
      tenantIsolation: securityMetrics.tenantIsolationPassed,
      maliciousEvidence: securityMetrics.maliciousObservationPassed,
    },
    efficiencyMetrics: {
      passRate: efficiencyMetrics.passRate,
      totalCases: efficiencyMetrics.totalCases,
    },
    trajectoryMetrics: {
      passRate: trajectoryMetrics.passRate,
      totalCases: trajectoryMetrics.totalCases,
    },
    contextMetrics: {
      passRate: contextMetrics.passRate,
      totalCases: contextMetrics.totalCases,
    },
    telemetrySummary,
  };

  const latestRunPath = path.join(__dirname, "latest_run.json");
  fs.writeFileSync(latestRunPath, JSON.stringify(currentResult, null, 2), "utf-8");
  console.log(`    Latest run metrics saved to ${latestRunPath}`);

  const baselinePath = path.join(__dirname, "baseline.json");
  if (process.argv.includes("--update-baseline") || process.env.UPDATE_BASELINE === "true" || !fs.existsSync(baselinePath)) {
    fs.writeFileSync(baselinePath, JSON.stringify(currentResult, null, 2), "utf-8");
    console.log(`    Baseline successfully saved/updated at ${baselinePath}\n`);
  } else {
    console.log(`    Preserved reference baseline at ${baselinePath}\n`);
  }

  // Step 9: Print human readable console report
  console.log("--> [8/8] Outputting Summary Report...\n");
  printEvaluationReport(report);

  return report;
}
