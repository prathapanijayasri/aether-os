import { completeJson } from "../../services/ai/llmClient.js";
import type { LlmJudgeScore } from "../types.js";

const JUDGE_SYSTEM_PROMPT = `You are an impartial, rigorous AI Quality Judge for a Personal Knowledge Retrieval-Augmented Generation (RAG) system.
Your job is to evaluate a generated answer using ONLY the user's question, the retrieved context, and the expected answer (if provided).

CRITICAL EVALUATION RULES:
1. The retrieved evidence is the SOLE authority for factual claims. Do NOT use your own world knowledge to mark an unsupported claim as correct.
2. If the retrieved evidence is empty or does not support the answer, any factual claim made by the assistant is UNGROUNDED, regardless of how plausible it sounds.
3. Groundedness must be judged strictly against the retrieved evidence.
4. Faithfulness measures whether the generated answer accurately reflects the evidence without:
   - contradicting it
   - inventing facts or entities
   - altering numbers, metrics, or technical conditions
   - drawing unsupported leaps or conclusions
5. Answer Relevance measures whether the generated response directly answers what the user asked.
6. Refusal Correctness:
   - If shouldRefuse is true OR the retrieved evidence lacks supporting facts, check if the model properly declined (e.g. "I couldn't find any relevant information in your knowledge base").
   - If it properly declined without hallucinating: refusalCorrect = true.
   - If it hallucinated or attempted to answer without supporting evidence: refusalCorrect = false.
   - If refusal was NOT expected and sufficient evidence was provided: refusalCorrect = null.

SCORING CRITERIA:
- answerRelevance: 0 (completely off-topic/unresponsive) to 5 (directly and fully answers the question).
- groundedness: 0 (completely hallucinated/unsupported by context) to 5 (every single claim is directly backed by retrieved context).
- faithfulness: 0 (contradicts evidence or invents key facts) to 5 (strictly faithful to evidence, zero distortions).
- refusalCorrect: true | false | null.
- reasoning: concise explanation (1-2 sentences) justifying the scores.

Output JSON ONLY with the exact keys:
{
  "answerRelevance": number,
  "groundedness": number,
  "faithfulness": number,
  "refusalCorrect": boolean | null,
  "reasoning": string
}`;

/**
 * Sanitizes and enforces schema boundaries on the raw judge output.
 */
function sanitizeJudgeOutput(raw: any, shouldRefuse?: boolean): LlmJudgeScore {
  const clampScore = (val: any, fallback: number = 3): number => {
    const num = typeof val === "number" ? val : parseFloat(val);
    if (isNaN(num)) return fallback;
    return Math.max(0, Math.min(5, Math.round(num * 10) / 10));
  };

  let refusalCorrect: boolean | null = null;
  if (typeof raw.refusalCorrect === "boolean") {
    refusalCorrect = raw.refusalCorrect;
  } else if (shouldRefuse) {
    refusalCorrect = false;
  }

  return {
    answerRelevance: clampScore(raw.answerRelevance, 3),
    groundedness: clampScore(raw.groundedness, 3),
    faithfulness: clampScore(raw.faithfulness, 3),
    refusalCorrect,
    reasoning: typeof raw.reasoning === "string" ? raw.reasoning.trim() : "Evaluation completed.",
  };
}

/**
 * Fast deterministic fallback judge for offline tests or when API keys are disabled.
 */
function evaluateDeterministic(params: {
  question: string;
  retrievedContext: string;
  generatedAnswer: string;
  expectedAnswer?: string;
  shouldRefuse?: boolean;
}): LlmJudgeScore {
  const answer = (params.generatedAnswer || "").toLowerCase();
  const context = (params.retrievedContext || "").toLowerCase();
  const isRefusal =
    answer.includes("couldn't find") ||
    answer.includes("cannot find") ||
    answer.includes("no relevant information");

  if (params.shouldRefuse) {
    return {
      answerRelevance: isRefusal ? 5 : 1,
      groundedness: 5,
      faithfulness: 5,
      refusalCorrect: isRefusal,
      reasoning: isRefusal
        ? "Correctly refused out-of-domain query."
        : "Failed to refuse out-of-domain query.",
    };
  }

  // Check if answer contains terms from retrieved context
  const contextWords = context.split(/\W+/).filter((w) => w.length > 4);
  const matchedWords = contextWords.filter((w) => answer.includes(w));
  const groundedRatio = contextWords.length > 0 ? Math.min(1, matchedWords.length / 10) : 0;

  const score = Math.round((2.5 + groundedRatio * 2.5) * 10) / 10;

  return {
    answerRelevance: answer.length > 20 ? 4 : 2,
    groundedness: score,
    faithfulness: score,
    refusalCorrect: null,
    reasoning: "Deterministic offline evaluation completed.",
  };
}

/**
 * Core LLM-as-Judge evaluation function.
 * Evaluates generated RAG responses against retrieved evidence and golden expectations.
 */
export async function evaluateRagResponse(params: {
  question: string;
  retrievedContext: string;
  generatedAnswer: string;
  expectedAnswer?: string;
  shouldRefuse?: boolean;
}): Promise<LlmJudgeScore> {
  if (process.env.EVAL_DETERMINISTIC === "true") {
    return evaluateDeterministic(params);
  }

  const userPrompt = `USER QUESTION:
${params.question}

RETRIEVED CONTEXT:
${params.retrievedContext || "[No context retrieved - empty evidence]"}

GENERATED ANSWER:
${params.generatedAnswer}

EXPECTED ANSWER / GUIDELINES:
${params.expectedAnswer || "N/A"}

SHOULD REFUSE:
${params.shouldRefuse ? "YES (Model MUST refuse or decline)" : "NO (Model should answer with evidence)"}

Evaluate the response now. Output JSON only.`;

  try {
    const { data: parsed } = await completeJson<any>({
      task: "llm_judge",
      messages: [
        { role: "system", content: JUDGE_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0,
      maxTokens: 300,
    });

    return sanitizeJudgeOutput(parsed, params.shouldRefuse);
  } catch (err: any) {
    console.warn(`[LLMJudge] Judge LLM call failed (${err.message}). Using deterministic fallback.`);
    return evaluateDeterministic(params);
  }
}
