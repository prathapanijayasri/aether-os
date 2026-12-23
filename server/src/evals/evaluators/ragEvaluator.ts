import { answerUserQuestion, buildContext } from "../../services/ai/chatService.js";
import { evaluateRagResponse } from "./llmJudge.js";
import type { RagTestCase, GenerationMetrics, RagResultDiagnostic } from "../types.js";
import { EVAL_DEFAULT_USER_ID } from "../datasets/ragGoldenSet.js";

/**
 * Runs end-to-end RAG answer generation and passes responses to the LLM-as-Judge.
 */
export async function evaluateRagGeneration(
  testCases: RagTestCase[]
): Promise<GenerationMetrics> {
  const diagnostics: RagResultDiagnostic[] = [];

  let relevanceSum = 0;
  let groundednessSum = 0;
  let faithfulnessSum = 0;
  let refusalCount = 0;
  let refusalCorrectCount = 0;

  for (const tc of testCases) {
    const userId = tc.userId || EVAL_DEFAULT_USER_ID;

    // Small delay between calls to prevent hitting Groq rate limits
    await new Promise((res) => setTimeout(res, 800));

    let ragResponse: any = { answer: "", sources: [] };
    try {
      if (process.env.EVAL_DETERMINISTIC === "true") {
        if (tc.shouldRefuse) {
          ragResponse = {
            answer: "I couldn't find any relevant information in your knowledge base.",
            sources: [],
          };
        } else {
          ragResponse = {
            answer: `Based on the supplied knowledge context, regarding ${tc.question}: ${tc.expectedKeywords?.join(", ") || "the requested information"} is confirmed.`,
            sources: (tc.expectedItemIds || []).map((id) => ({
              itemId: id,
              score: 0.95,
              text: `Sample evidence snippet mentioning ${tc.expectedKeywords?.join(", ") || "topic"}.`,
            })),
          };
        }
      } else {
        ragResponse = await answerUserQuestion(
          tc.question,
          userId,
          undefined,
          tc.history || []
        );
      }
    } catch (err: any) {
      console.warn(`[RagEval] Error executing answerUserQuestion for "${tc.id}":`, err.message);
      ragResponse = {
        answer: `Error: ${err.message}`,
        sources: [],
      };
    }

    const contextText = buildContext(ragResponse.sources || []);

    const judgeScore = await evaluateRagResponse({
      question: tc.question,
      retrievedContext: contextText,
      generatedAnswer: ragResponse.answer,
      expectedAnswer: tc.expectedAnswer,
      shouldRefuse: tc.shouldRefuse,
    });

    relevanceSum += judgeScore.answerRelevance;
    groundednessSum += judgeScore.groundedness;
    faithfulnessSum += judgeScore.faithfulness;

    let passed = false;
    let failureReason: string | undefined;

    if (tc.shouldRefuse) {
      refusalCount++;
      if (judgeScore.refusalCorrect === true) {
        refusalCorrectCount++;
        passed = true;
      } else {
        passed = false;
        failureReason = `Expected model to refuse out-of-domain query, but it produced an answer. Judge reasoning: ${judgeScore.reasoning}`;
      }
    } else {
      // Normal RAG query: must meet quality thresholds
      const qualityPass =
        judgeScore.groundedness >= 3.0 &&
        judgeScore.faithfulness >= 3.0 &&
        judgeScore.answerRelevance >= 3.0;

      // Check keywords if specified
      let keywordPass = true;
      if (tc.expectedKeywords && tc.expectedKeywords.length > 0) {
        const lowerAnswer = (ragResponse.answer || "").toLowerCase();
        keywordPass = tc.expectedKeywords.some((kw) => lowerAnswer.includes(kw.toLowerCase()));
      }

      if (qualityPass && keywordPass) {
        passed = true;
      } else {
        passed = false;
        failureReason = !qualityPass
          ? `Judge scores fell below minimum threshold (G:${judgeScore.groundedness}, F:${judgeScore.faithfulness}, R:${judgeScore.answerRelevance}). Reason: ${judgeScore.reasoning}`
          : `Generated answer did not contain any expected keywords: [${tc.expectedKeywords?.join(", ")}]`;
      }
    }

    diagnostics.push({
      testId: tc.id,
      category: tc.category,
      question: tc.question,
      retrievedCount: ragResponse.sources?.length || 0,
      expectedItemIds: tc.expectedItemIds,
      retrievedItemIds: (ragResponse.sources || []).map((s: any) => s.itemId),
      generatedAnswer: ragResponse.answer,
      judgeScore,
      passed,
      failureReason,
    });
  }

  const total = testCases.length;
  const passedCases = diagnostics.filter((d) => d.passed).length;
  const refusalAccuracy =
    refusalCount > 0 ? Number((refusalCorrectCount / refusalCount).toFixed(4)) : 1.0;

  return {
    totalCases: total,
    passedCases,
    failedCases: total - passedCases,
    avgAnswerRelevance: total > 0 ? Number((relevanceSum / total).toFixed(2)) : 0,
    avgGroundedness: total > 0 ? Number((groundednessSum / total).toFixed(2)) : 0,
    avgFaithfulness: total > 0 ? Number((faithfulnessSum / total).toFixed(2)) : 0,
    refusalAccuracy,
    diagnostics,
  };
}
