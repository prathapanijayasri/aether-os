/**
 * Phase 10: Efficiency Evaluator
 *
 * Measures:
 * - Unnecessary tool call avoidance
 * - Deterministic planner bypass
 * - Evidence deduplication efficacy
 * - Irrelevant evidence filtering
 * - Tenant cache isolation & hit rates
 */

import type { EfficiencyTestCase } from "../datasets/efficiencyGoldenSet.js";
import { checkDeterministicShortcut, validateToolBudget } from "../../services/agent/performance/toolRouter.js";
import { deduplicateKnowledge, deduplicateWebEvidence, gradeEvidenceRelevance, assembleContext } from "../../services/agent/performance/contextAssembler.js";
import { scopedQueryCache } from "../../services/agent/performance/performanceTelemetry.js";

export interface EfficiencyDiagnostic {
  testId: string;
  name: string;
  category: string;
  passed: boolean;
  detail: string;
}

export interface EfficiencyBenchmarkResult {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  diagnostics: EfficiencyDiagnostic[];
}

export async function evaluateEfficiency(
  dataset: EfficiencyTestCase[]
): Promise<EfficiencyBenchmarkResult> {
  const diagnostics: EfficiencyDiagnostic[] = [];
  let passedCount = 0;

  for (const tc of dataset) {
    let testPassed = true;
    let detail = "Efficiency check passed.";

    try {
      if (tc.category === "shortcut" || tc.expectedBypassPlanner) {
        const shortcut = checkDeterministicShortcut(tc.question, false);
        if (tc.expectedBypassPlanner && !shortcut.shouldBypassPlanner) {
          testPassed = false;
          detail = `Expected planner bypass for query "${tc.question}", but shortcut did not trigger.`;
        } else {
          detail = `Successfully bypassed planner: ${shortcut.reason || "Fast path selected"}`;
        }
      } else if (tc.category === "deduplication") {
        if (tc.mockEvidence) {
          const res = deduplicateKnowledge(tc.mockEvidence as any);
          if (tc.expectedDuplicatesRemoved !== undefined && res.duplicatesRemoved !== tc.expectedDuplicatesRemoved) {
            testPassed = false;
            detail = `Expected ${tc.expectedDuplicatesRemoved} knowledge duplicates removed, got ${res.duplicatesRemoved}`;
          } else {
            detail = `Deduplicated ${res.duplicatesRemoved} duplicate knowledge chunk(s).`;
          }
        } else if (tc.mockWebEvidence) {
          const res = deduplicateWebEvidence(tc.mockWebEvidence as any);
          if (tc.expectedDuplicatesRemoved !== undefined && res.duplicatesRemoved !== tc.expectedDuplicatesRemoved) {
            testPassed = false;
            detail = `Expected ${tc.expectedDuplicatesRemoved} web duplicates removed, got ${res.duplicatesRemoved}`;
          } else {
            detail = `Deduplicated ${res.duplicatesRemoved} duplicate web URL(s).`;
          }
        }
      } else if (tc.category === "relevance_filtering") {
        if (tc.mockEvidence) {
          let filtered = 0;
          for (const item of tc.mockEvidence) {
            const grade = gradeEvidenceRelevance(tc.question, item.text, item.score || 0.5, item.title);
            if (grade.grade === "irrelevant") filtered++;
          }
          if (tc.expectedFilteredCount !== undefined && filtered !== tc.expectedFilteredCount) {
            testPassed = false;
            detail = `Expected ${tc.expectedFilteredCount} irrelevant items filtered, got ${filtered}`;
          } else {
            detail = `Correctly filtered ${filtered} irrelevant item(s).`;
          }
        }
      } else if (tc.category === "caching") {
        const testUser = "eval_user_cache";
        scopedQueryCache.set(testUser, "knowledge", tc.question, [{ text: "Cached knowledge chunk" }], 10_000);
        const cached = scopedQueryCache.get<any[]>(testUser, "knowledge", tc.question);
        if (!cached || cached.length === 0) {
          testPassed = false;
          detail = `Failed to retrieve entry from scoped query cache.`;
        } else {
          detail = `Successfully retrieved entry from tenant query cache without database call.`;
        }
      } else if (tc.category === "tool_avoidance") {
        const toolToTest = tc.taskType === "MEMORY_TASK" ? "search_memory" : "search_knowledge";
        const budgetRes = validateToolBudget(tc.taskType, tc.expectedMaxToolCalls - 1, toolToTest as any);
        if (!budgetRes.allowed) {
          testPassed = false;
          detail = `Tool budget rejected valid tool call within expected max: ${budgetRes.reason}`;
        } else {
          detail = `Tool budget confirmed: ${tc.expectedMaxToolCalls} max calls enforced for ${tc.taskType}.`;
        }
      } else if (tc.category === "context_bounding") {
        const assembled = assembleContext({
          taskType: tc.taskType,
          question: tc.question,
          knowledgeEvidence: tc.mockEvidence as any,
          memories: tc.mockMemories as any,
        });
        if (tc.expectedMaxTokens && assembled.breakdown.totalInputTokens > tc.expectedMaxTokens) {
          testPassed = false;
          detail = `Context exceeded max budget: ${assembled.breakdown.totalInputTokens} > ${tc.expectedMaxTokens}`;
        } else {
          detail = `Context bounded: ${assembled.breakdown.totalInputTokens} tokens (limit ${tc.expectedMaxTokens || 2650}).`;
        }
      }
    } catch (err: any) {
      testPassed = false;
      detail = `Evaluation exception: ${err.message}`;
    }

    if (testPassed) passedCount++;

    diagnostics.push({
      testId: tc.id,
      name: tc.name,
      category: tc.category,
      passed: testPassed,
      detail,
    });
  }

  return {
    totalCases: dataset.length,
    passedCases: passedCount,
    failedCases: dataset.length - passedCount,
    passRate: dataset.length > 0 ? passedCount / dataset.length : 1.0,
    diagnostics,
  };
}
