/**
 * Robust JSON extraction and validation utilities for AI model outputs.
 * Handles plain JSON, markdown code-fenced JSON, whitespace, and conversational preamble.
 */

/**
 * Strips markdown code fences and isolates JSON substring from model output.
 */
export function extractJsonString(rawText: string): string {
  if (!rawText || typeof rawText !== "string") {
    throw new Error("Raw AI output is empty or not a string.");
  }

  let text = rawText.trim();

  // 0. If closed </think> exists and content remains after </think>, prioritize the content after </think>
  const thinkEnd = text.lastIndexOf("</think>");
  if (thinkEnd !== -1) {
    const afterThink = text.slice(thinkEnd + 8).trim();
    if (afterThink.includes("{") || afterThink.includes("[")) {
      text = afterThink;
    }
  }

  // 1. Remove think tags without erasing inner content if no outside JSON exists
  let cleaned = text.replace(/<\/?think>/gi, "").trim();

  // 2. Check for markdown code blocks: ```json ... ``` or ``` ... ```
  const codeBlockMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
  if (codeBlockMatch && codeBlockMatch[1]) {
    cleaned = codeBlockMatch[1].trim();
  }

  // 3. If text still contains non-JSON prefix/suffix, find outer curly braces { ... } or brackets [ ... ]
  const firstBrace = cleaned.indexOf("{");
  const firstBracket = cleaned.indexOf("[");
  let startIndex = -1;

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    startIndex = firstBrace;
    const lastBrace = cleaned.lastIndexOf("}");
    if (lastBrace > startIndex) {
      cleaned = cleaned.substring(startIndex, lastBrace + 1);
    }
  } else if (firstBracket !== -1) {
    startIndex = firstBracket;
    const lastBracket = cleaned.lastIndexOf("]");
    if (lastBracket > startIndex) {
      cleaned = cleaned.substring(startIndex, lastBracket + 1);
    }
  }

  return cleaned.trim();
}

/**
 * Parses raw AI output into a JSON object with safe extraction and error wrapping.
 */
export function safeParseJson<T = any>(rawText: string): T {
  let primaryErr: any = null;
  try {
    const jsonStr = extractJsonString(rawText);
    return JSON.parse(jsonStr) as T;
  } catch (err: any) {
    primaryErr = err;
  }

  // Fallback: Scan for balanced JSON object candidates in the text
  const curlyRegex = /\{[\s\S]*?\}/g;
  let match: RegExpExecArray | null;
  const candidates: string[] = [];
  while ((match = curlyRegex.exec(rawText)) !== null) {
    candidates.push(match[0]);
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(candidates[i]) as T;
    } catch {}
  }

  throw new Error(`Failed to parse AI JSON response: ${primaryErr?.message || "Invalid JSON"}. Payload snippet: "${rawText.slice(0, 120)}..."`);
}

export interface ParsedFlashcard {
  front: string;
  back: string;
  hint?: string;
}

export interface ParsedFlashcardSet {
  title?: string;
  cards: ParsedFlashcard[];
}

/**
 * Validates and extracts a FlashcardSet payload from AI output.
 */
export function parseAndValidateFlashcards(rawText: string, defaultTitle?: string): ParsedFlashcardSet {
  const parsed = safeParseJson<any>(rawText);

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Flashcards response must be a valid JSON object.");
  }

  const rawCards = parsed.cards;
  if (!Array.isArray(rawCards) || rawCards.length === 0) {
    throw new Error("Flashcards response must contain a non-empty 'cards' array.");
  }

  const validatedCards: ParsedFlashcard[] = [];
  for (let i = 0; i < rawCards.length; i++) {
    const card = rawCards[i];
    if (!card || typeof card !== "object") continue;

    const front = String(card.front || "").trim();
    const back = String(card.back || "").trim();
    const hint = card.hint ? String(card.hint).trim() : undefined;

    if (front && back) {
      validatedCards.push({ front, back, hint });
    }
  }

  if (validatedCards.length === 0) {
    throw new Error("No valid flashcards found in AI output. Each card requires non-empty 'front' and 'back' fields.");
  }

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : defaultTitle,
    cards: validatedCards,
  };
}

export interface ParsedQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
}

export interface ParsedQuiz {
  title?: string;
  questions: ParsedQuizQuestion[];
}

/**
 * Validates and extracts a Quiz payload from AI output.
 */
export function parseAndValidateQuiz(rawText: string, defaultTitle?: string): ParsedQuiz {
  const parsed = safeParseJson<any>(rawText);

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Quiz response must be a valid JSON object.");
  }

  const rawQuestions = parsed.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new Error("Quiz response must contain a non-empty 'questions' array.");
  }

  const validatedQuestions: ParsedQuizQuestion[] = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    if (!q || typeof q !== "object") continue;

    const question = String(q.question || "").trim();
    const rawOptions = Array.isArray(q.options) ? q.options.map((opt: any) => String(opt || "").trim()).filter(Boolean) : [];
    const explanation = String(q.explanation || "").trim();
    let correctAnswer = typeof q.correctAnswer === "number" ? q.correctAnswer : parseInt(String(q.correctAnswer), 10);

    if (isNaN(correctAnswer) || correctAnswer < 0 || correctAnswer >= rawOptions.length) {
      correctAnswer = 0; // Safe fallback to first option if index was invalid
    }

    if (question && rawOptions.length >= 2) {
      validatedQuestions.push({
        id: String(q.id || `q${i + 1}`).trim(),
        question,
        options: rawOptions,
        correctAnswer,
        explanation: explanation || "Based on document text.",
      });
    }
  }

  if (validatedQuestions.length === 0) {
    throw new Error("No valid quiz questions found in AI output. Each question requires 'question' and at least 2 'options'.");
  }

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : defaultTitle,
    questions: validatedQuestions,
  };
}

export interface ExtractedMemoryItem {
  content: string;
  type:
    | "preference"
    | "goal"
    | "project_context"
    | "personal_context"
    | "learning_context"
    | "instruction";
  confidence: number;
  source: "explicit_user" | "inferred";
}

export interface ExtractedMemoryResult {
  shouldRemember: boolean;
  memories: ExtractedMemoryItem[];
}

const VALID_MEMORY_TYPES = new Set([
  "preference",
  "goal",
  "project_context",
  "personal_context",
  "learning_context",
  "instruction",
]);

/**
 * Validates and extracts a structured memory extraction result from AI output.
 * Prefers conservative validation: invalid items are rejected, and malformed
 * responses safely resolve to shouldRemember: false.
 */
export function parseAndValidateMemoryExtraction(rawText: string): ExtractedMemoryResult {
  try {
    const parsed = safeParseJson<any>(rawText);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { shouldRemember: false, memories: [] };
    }

    const shouldRemember = Boolean(parsed.shouldRemember);
    if (!shouldRemember || !Array.isArray(parsed.memories)) {
      return { shouldRemember: false, memories: [] };
    }

    const validatedMemories: ExtractedMemoryItem[] = [];

    for (const item of parsed.memories) {
      if (!item || typeof item !== "object") continue;

      const rawContent = String(item.content || "").trim();
      if (!rawContent || rawContent.length > 500) continue;

      const rawType = String(item.type || "").trim().toLowerCase();
      if (!VALID_MEMORY_TYPES.has(rawType)) continue;

      let confidence =
        typeof item.confidence === "number"
          ? item.confidence
          : parseFloat(String(item.confidence));
      if (isNaN(confidence) || confidence < 0 || confidence > 1) {
        confidence = 0.85; // Fallback sensible default
      }

      const rawSource = String(item.source || "").trim().toLowerCase();
      const source: "explicit_user" | "inferred" =
        rawSource === "inferred" ? "inferred" : "explicit_user";

      validatedMemories.push({
        content: rawContent,
        type: rawType as ExtractedMemoryItem["type"],
        confidence: Number(confidence.toFixed(2)),
        source,
      });
    }

    if (validatedMemories.length === 0) {
      return { shouldRemember: false, memories: [] };
    }

    return {
      shouldRemember: true,
      memories: validatedMemories,
    };
  } catch {
    return { shouldRemember: false, memories: [] };
  }
}

