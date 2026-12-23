import type { TaskClass } from "./planTypes.js";
import { completeJson } from "../../ai/llmClient.js";
import { PROMPT_VERSIONS } from "../../ai/promptVersions.js";

/**
 * Fast deterministic heuristic rule checks to classify tasks without LLM latency.
 */
export function fastClassifyTask(query: string, historyLength: number = 0): TaskClass | null {
  const q = query.trim().toLowerCase();

  // 1. Follow-up & simple memory checks
  if (
    historyLength > 0 &&
    (q.startsWith("and ") ||
      q.startsWith("what about") ||
      q.startsWith("continue") ||
      q.startsWith("tell me more") ||
      q.startsWith("what else"))
  ) {
    return "FOLLOW_UP";
  }

  // Simple memory / personal preference lookups (Section 7: simple memory lookups bypass planner)
  if (/\b(what did i (tell|say)|my preferred|my preference|my favorite|what is my (project|role|goal|preference))\b/i.test(q)) {
    return "SIMPLE_QA";
  }

  // 2. Comparison checks
  if (/\b(compare|versus| vs | vs\. |difference between|trade-?offs between)\b/i.test(q)) {
    return "COMPARISON";
  }

  // 3. Multi-hop / relationship checks
  if (/\b(connect(ed)? to|connection between|connected through|relationship between|relies on.*which|depends on.*which|path between)\b/i.test(q)) {
    return "MULTI_HOP";
  }

  // 4. Study / Learning plan checks
  if (/\b(study guide|quiz me|curriculum|flashcards|learning plan|test my knowledge)\b/i.test(q)) {
    return "STUDY";
  }

  // 5. Deep analysis / risk assessment
  if (/\b(analyze|architectural analysis|evaluate risks|technical risks|bottlenecks in|audit my)\b/i.test(q)) {
    return "ANALYSIS";
  }

  // 6. Multi-source research
  if (/\b(research|deep dive|investigate across|find all information about|comprehensive report)\b/i.test(q)) {
    return "RESEARCH";
  }

  // 7. Multi-source synthesis
  if (/\b(synthesize|cross-reference|combine my notes and|reconcile|aggregate findings)\b/i.test(q)) {
    return "SYNTHESIS";
  }

  // 8. Single document lookup
  if (
    /\b(in this document|in document|in (my )?note( titled)?|from (my )?note( titled)?|in file|using my uploaded|my uploaded pdf|from my pdf|in my pdf|from my document|cite the relevant sections)\b/i.test(
      q
    )
  ) {
    return "SINGLE_DOCUMENT";
  }

  // 9. Short, simple definitional QA
  if (q.length < 50 && /^(what is|who is|define|where is|when was|what does)\b/i.test(q)) {
    return "SIMPLE_QA";
  }

  return null;
}

/**
 * Classifies a user query into a TaskClass using heuristics first, falling back to LLM.
 */
export async function classifyTask(
  query: string,
  history: { role: string; content: string }[] = [],
  signal?: AbortSignal
): Promise<TaskClass> {
  const fast = fastClassifyTask(query, history.length);
  if (fast) {
    return fast;
  }

  try {
    const prompt = `Classify the following user query into exactly ONE task class:
- SIMPLE_QA: Simple direct factual question or definition.
- FOLLOW_UP: Direct follow-up to prior conversational context.
- SINGLE_DOCUMENT: Question specifically targeting a single known document or note.
- COMPARISON: Explicit comparison between two or more technologies, concepts, or systems.
- MULTI_HOP: Questions requiring multi-step entity traversal or discovering connections between disparate items.
- RESEARCH: In-depth exploration across multiple knowledge sources, memory, or web.
- ANALYSIS: Complex architectural, structural, or risk evaluation.
- PLANNING: Creating a multi-step project or execution roadmap.
- STUDY: Conceptual breakdown, study guide, or self-test.
- SYNTHESIS: Multi-document aggregation, reconciliation, or broad synthesis.

User Query: "${query.replace(/"/g, '\\"')}"

Respond with strict JSON only:
{"taskClass": "<TASK_CLASS>"}`;

    const res = await completeJson<{ taskClass: TaskClass }>({
      task: "agent_task_classification",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.0,
      maxTokens: 50,
      signal,
      promptVersion: PROMPT_VERSIONS.TASK_CLASSIFICATION,
    });

    const validClasses: Set<TaskClass> = new Set([
      "SIMPLE_QA",
      "FOLLOW_UP",
      "SINGLE_DOCUMENT",
      "COMPARISON",
      "MULTI_HOP",
      "RESEARCH",
      "ANALYSIS",
      "PLANNING",
      "STUDY",
      "SYNTHESIS",
    ]);

    const parsed = res.data?.taskClass;
    if (parsed && validClasses.has(parsed)) {
      return parsed;
    }
    return "RESEARCH";
  } catch (err) {
    // Graceful fallback to RESEARCH or SIMPLE_QA
    return query.length < 60 ? "SIMPLE_QA" : "RESEARCH";
  }
}

/**
 * Determines whether a given TaskClass warrants generating an execution plan.
 */
export function shouldCreatePlan(taskType: TaskClass): boolean {
  switch (taskType) {
    case "SIMPLE_QA":
    case "FOLLOW_UP":
    case "SINGLE_DOCUMENT":
      return false;
    case "COMPARISON":
    case "MULTI_HOP":
    case "RESEARCH":
    case "ANALYSIS":
    case "PLANNING":
    case "STUDY":
    case "SYNTHESIS":
    default:
      return true;
  }
}
