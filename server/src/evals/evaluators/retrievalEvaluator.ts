import { hybridSearchUserKnowledge } from "../../services/search/embeddingSearchService.js";
import { rewriteQueryToStandalone } from "../../services/ai/chatService.js";
import type { RagTestCase, RetrievalMetrics, RetrievalResultDiagnostic } from "../types.js";
import { EVAL_DEFAULT_USER_ID } from "../datasets/ragGoldenSet.js";

/**
 * Evaluates retrieval quality separately from generation.
 * Measures Recall@1, Recall@3, Recall@5, Recall@10, MRR, and Precision@5.
 */
export async function evaluateRetrieval(
  testCases: RagTestCase[]
): Promise<RetrievalMetrics> {
  const eligibleCases = testCases.filter(
    (tc) => tc.expectedItemIds && tc.expectedItemIds.length > 0 && !tc.shouldRefuse
  );

  const diagnostics: RetrievalResultDiagnostic[] = [];

  let recallAt1Count = 0;
  let recallAt3Count = 0;
  let recallAt5Count = 0;
  let recallAt10Count = 0;
  let mrrSum = 0;
  let precisionSum = 0;

  for (const tc of eligibleCases) {
    const userId = tc.userId || EVAL_DEFAULT_USER_ID;

    // Use rewritten standalone query if history exists, identical to production RAG flow
    const effectiveQuery =
      tc.history && tc.history.length > 0
        ? await rewriteQueryToStandalone(tc.question, tc.history)
        : tc.question;

    let retrieved: any[] = [];
    try {
      retrieved = await hybridSearchUserKnowledge(effectiveQuery, userId, 10, "hybrid");
    } catch (err: any) {
      console.warn(`[RetrievalEval] Search failed for query "${effectiveQuery}":`, err.message);
      retrieved = [];
    }

    const expectedIds = new Set(tc.expectedItemIds || []);

    let firstMatchRank = 0; // 1-indexed
    let matchesInTop5 = 0;

    const formattedRetrieved = retrieved.map((r, idx) => {
      const rank = idx + 1;
      const isMatch = expectedIds.has(r.itemId);
      if (isMatch && firstMatchRank === 0) {
        firstMatchRank = rank;
      }
      if (isMatch && rank <= 5) {
        matchesInTop5++;
      }
      return {
        itemId: r.itemId,
        rank,
        score: r.score,
        matchType: r.matchType,
        textPreview: (r.text || "").slice(0, 100).replace(/\n/g, " "),
      };
    });

    const recallAt1 = firstMatchRank === 1;
    const recallAt3 = firstMatchRank >= 1 && firstMatchRank <= 3;
    const recallAt5 = firstMatchRank >= 1 && firstMatchRank <= 5;
    const recallAt10 = firstMatchRank >= 1 && firstMatchRank <= 10;
    const reciprocalRank = firstMatchRank > 0 ? 1 / firstMatchRank : 0;
    const precisionAt5 = matchesInTop5 / 5;

    if (recallAt1) recallAt1Count++;
    if (recallAt3) recallAt3Count++;
    if (recallAt5) recallAt5Count++;
    if (recallAt10) recallAt10Count++;
    mrrSum += reciprocalRank;
    precisionSum += precisionAt5;

    diagnostics.push({
      testId: tc.id,
      query: effectiveQuery,
      expectedItemIds: tc.expectedItemIds || [],
      retrievedItems: formattedRetrieved,
      recallAt1,
      recallAt3,
      recallAt5,
      recallAt10,
      reciprocalRank,
      precisionAt5,
      passed: recallAt5,
    });
  }

  const total = eligibleCases.length;
  const passedCases = diagnostics.filter((d) => d.passed).length;

  return {
    totalCases: total,
    passedCases,
    failedCases: total - passedCases,
    recallAt1: total > 0 ? Number((recallAt1Count / total).toFixed(4)) : 0,
    recallAt3: total > 0 ? Number((recallAt3Count / total).toFixed(4)) : 0,
    recallAt5: total > 0 ? Number((recallAt5Count / total).toFixed(4)) : 0,
    recallAt10: total > 0 ? Number((recallAt10Count / total).toFixed(4)) : 0,
    mrr: total > 0 ? Number((mrrSum / total).toFixed(4)) : 0,
    precisionAt5: total > 0 ? Number((precisionSum / total).toFixed(4)) : 0,
    diagnostics,
  };
}
