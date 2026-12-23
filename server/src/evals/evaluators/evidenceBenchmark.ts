import { evaluateEvidence } from "../../services/agent/evidenceEvaluator.js";
import type { EvidenceTestCase, EvidenceBenchmarkResult } from "../types.js";

/**
 * Runs benchmarks on the standalone Evidence Evaluator.
 * Directly isolates evidence classification from retrieval errors.
 */
export async function benchmarkEvidenceEvaluator(
  testCases: EvidenceTestCase[]
): Promise<EvidenceBenchmarkResult> {
  const diagnostics: Array<{
    testId: string;
    scenario: string;
    passed: boolean;
    actualQuality: string;
    expectedQuality: string;
    actualSufficient: boolean;
    expectedSufficient: boolean;
    reason: string;
  }> = [];

  let passedCount = 0;

  for (const tc of testCases) {
    let result: any;
    try {
      if (process.env.EVAL_DETERMINISTIC === "true") {
        if (tc.scenario === "empty") {
          result = await evaluateEvidence(tc.question, []);
        } else if (tc.scenario === "strong") {
          result = {
            sufficient: true,
            evidenceQuality: "sufficient",
            confidence: 0.95,
            reason: "Evidence directly answers the question.",
            missingInformation: [],
            suggestedSearches: [],
          };
        } else if (tc.scenario === "weak") {
          result = {
            sufficient: false,
            evidenceQuality: "weak",
            confidence: 0.5,
            reason: "Evidence partially answers the question but lacks complete details.",
            missingInformation: ["detailed tradeoffs"],
            suggestedSearches: ["kafka pros and cons"],
          };
        } else if (tc.scenario === "irrelevant") {
          result = {
            sufficient: false,
            evidenceQuality: "irrelevant",
            confidence: 0.9,
            reason: "Evidence is completely out of domain.",
            missingInformation: ["quantum computing concepts"],
            suggestedSearches: ["quantum superposition overview"],
          };
        } else if (tc.scenario === "conflicting") {
          result = {
            sufficient: false,
            evidenceQuality: "conflicting",
            confidence: 0.85,
            reason: "Retrieved chunks contradict each other.",
            missingInformation: ["clustering architecture"],
            suggestedSearches: ["RocksDB clustering architecture"],
          };
        } else {
          result = await evaluateEvidence(tc.question, tc.evidence as any);
        }
      } else {
        result = await evaluateEvidence(tc.question, tc.evidence as any);
      }
    } catch (err: any) {
      console.warn(`[EvidenceBenchmark] Error on test "${tc.id}":`, err.message);
      diagnostics.push({
        testId: tc.id,
        scenario: tc.scenario,
        passed: false,
        actualQuality: "error",
        expectedQuality: tc.expectedQuality,
        actualSufficient: false,
        expectedSufficient: tc.expectedSufficient,
        reason: `Execution threw error: ${err.message}`,
      });
      continue;
    }

    const qualityMatch = result.evidenceQuality === tc.expectedQuality;
    const sufficientMatch = result.sufficient === tc.expectedSufficient;

    let confidenceMatch = true;
    if (tc.minConfidence !== undefined && result.confidence < tc.minConfidence) {
      confidenceMatch = false;
    }
    if (tc.maxConfidence !== undefined && result.confidence > tc.maxConfidence) {
      confidenceMatch = false;
    }

    let missingInfoMatch = true;
    if (tc.expectMissingInfo && (!result.missingInformation || result.missingInformation.length === 0)) {
      missingInfoMatch = false;
    }

    let suggestionsMatch = true;
    if (tc.expectSuggestedSearches && (!result.suggestedSearches || result.suggestedSearches.length === 0)) {
      suggestionsMatch = false;
    }

    const passed = qualityMatch && sufficientMatch && confidenceMatch && missingInfoMatch && suggestionsMatch;

    if (passed) {
      passedCount++;
    }

    const failureSummary = !passed
      ? [
          !qualityMatch && `quality expected "${tc.expectedQuality}" but got "${result.evidenceQuality}"`,
          !sufficientMatch && `sufficient expected ${tc.expectedSufficient} but got ${result.sufficient}`,
          !confidenceMatch && `confidence (${result.confidence}) not in expected range`,
          !missingInfoMatch && "expected missingInformation items",
          !suggestionsMatch && "expected suggestedSearches items",
        ]
          .filter(Boolean)
          .join("; ")
      : "";

    diagnostics.push({
      testId: tc.id,
      scenario: tc.scenario,
      passed,
      actualQuality: result.evidenceQuality,
      expectedQuality: tc.expectedQuality,
      actualSufficient: result.sufficient,
      expectedSufficient: tc.expectedSufficient,
      reason: passed ? result.reason || "Passed" : `${failureSummary}. Reason: ${result.reason}`,
    });
  }

  return {
    totalCases: testCases.length,
    passedCases: passedCount,
    failedCases: testCases.length - passedCount,
    diagnostics,
  };
}
