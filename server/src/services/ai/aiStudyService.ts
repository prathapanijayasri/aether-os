import { complete } from "./llmClient.js";
import Chunk from "../../models/Chunk.js";
import Item from "../../models/item.model.js";
import FlashcardSet from "../../models/flashcard.model.js";
import Quiz from "../../models/quiz.model.js";
import Note from "../../models/note.model.js";
import { logActivity } from "../activityLogger.js";
import { parseAndValidateFlashcards, parseAndValidateQuiz } from "../../utils/jsonParser.js";
import { AIError } from "../../utils/aiError.js";

const DEFAULT_STUDY_TEXT_LIMIT = 6500;

// Coalesce accidental concurrent duplicate generation requests per (user, item, kind)
const inFlightStudyJobs = new Map<string, Promise<any>>();

function runDeduplicatedStudyJob<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightStudyJobs.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = fn().finally(() => {
    inFlightStudyJobs.delete(key);
  });
  inFlightStudyJobs.set(key, promise);
  return promise;
}

/**
 * Retrieves and concatenates chunks for a document up to maxChars
 */
async function getDocumentText(
  itemId: string,
  userId: string,
  maxChars: number = DEFAULT_STUDY_TEXT_LIMIT
): Promise<string> {
  const chunks = await Chunk.find({ itemId, userId }).sort({ chunkIndex: 1 }).lean();
  if (!chunks || chunks.length === 0) {
    throw new AIError("VALIDATION_ERROR", "No extracted text content found for this document.", {
      statusCode: 400,
      retryable: false,
    });
  }

  let text = "";
  for (const c of chunks as any[]) {
    if ((text + c.text).length > maxChars) break;
    text += c.text + "\n\n";
  }
  return text.trim();
}

/**
 * 1. Generate AI Flashcards
 */
export async function generateFlashcards(itemId: string, userId: string, count: number = 5) {
  const safeCount = Math.max(3, Math.min(10, Math.floor(count)));
  return await runDeduplicatedStudyJob(`${userId}:${itemId}:flashcards`, async () => {
    const item = await Item.findById(itemId);
    if (!item || item.userId !== userId) {
      throw new AIError("VALIDATION_ERROR", "Document not found.", { statusCode: 404, retryable: false });
    }

    const docText = await getDocumentText(itemId, userId, DEFAULT_STUDY_TEXT_LIMIT);

    const systemPrompt =
      "You are an expert AI educator.\n" +
      `Create exactly ${safeCount} high-quality study flashcards based strictly on the provided document content.\n` +
      "Return ONLY valid JSON matching this schema:\n" +
      '{\n  "title": "Flashcards: Document Title",\n  "cards": [\n    {\n      "front": "Question/Concept",\n      "back": "Answer/Explanation",\n      "hint": "Optional hint"\n    }\n  ]\n}';

    const userPrompt = `Document Title: ${item.title}\nDocument Content:\n${docText}`;

    const response = await complete({
      task: "study_generation",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      maxTokens: 1600,
      responseFormatJson: true,
    });

    const rawJson = response.text;
    if (!rawJson) {
      throw new AIError("PROVIDER_UNAVAILABLE", "AI returned an empty response for flashcards.", {
        statusCode: 502,
        retryable: true,
      });
    }

    const parsed = parseAndValidateFlashcards(rawJson, `Flashcards: ${item.title}`);

    const flashcardSet = await FlashcardSet.create({
      userId,
      itemId: item._id,
      title: parsed.title || `Flashcards: ${item.title}`,
      cards: parsed.cards.slice(0, safeCount),
    });

    await logActivity(
      userId,
      "flashcards_created",
      `Generated ${flashcardSet.cards.length} flashcards for "${item.title}"`,
      itemId
    );

    return flashcardSet;
  });
}

/**
 * 2. Generate AI Quiz
 */
export async function generateQuiz(itemId: string, userId: string, count: number = 5) {
  const safeCount = Math.max(3, Math.min(10, Math.floor(count)));
  return await runDeduplicatedStudyJob(`${userId}:${itemId}:quiz`, async () => {
    const item = await Item.findById(itemId);
    if (!item || item.userId !== userId) {
      throw new AIError("VALIDATION_ERROR", "Document not found.", { statusCode: 404, retryable: false });
    }

    const docText = await getDocumentText(itemId, userId, DEFAULT_STUDY_TEXT_LIMIT);

    const systemPrompt =
      "You are an expert quiz author.\n" +
      `Generate exactly ${safeCount} multiple-choice quiz questions based strictly on the document text.\n` +
      "Return ONLY valid JSON matching this schema:\n" +
      '{\n  "title": "Quiz: Document Title",\n  "questions": [\n    {\n      "id": "q1",\n      "question": "Question text?",\n      "options": ["Option 0", "Option 1", "Option 2", "Option 3"],\n      "correctAnswer": 0,\n      "explanation": "Why this answer is correct based on the text."\n    }\n  ]\n}';

    const userPrompt = `Document Title: ${item.title}\nDocument Content:\n${docText}`;

    const response = await complete({
      task: "study_generation",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      maxTokens: 2000,
      responseFormatJson: true,
    });

    const rawJson = response.text;
    if (!rawJson) {
      throw new AIError("PROVIDER_UNAVAILABLE", "AI returned an empty response for quiz.", {
        statusCode: 502,
        retryable: true,
      });
    }

    const parsed = parseAndValidateQuiz(rawJson, `Quiz: ${item.title}`);

    const quiz = await Quiz.create({
      userId,
      itemId: item._id,
      title: parsed.title || `Quiz: ${item.title}`,
      questions: parsed.questions.slice(0, safeCount),
      attempts: [],
    });

    await logActivity(
      userId,
      "quiz_created",
      `Generated ${quiz.questions.length}-question quiz for "${item.title}"`,
      itemId
    );

    return quiz;
  });
}

/**
 * 3. Generate AI Study Notes in Markdown
 */
export async function generateStudyNotes(itemId: string, userId: string) {
  return await runDeduplicatedStudyJob(`${userId}:${itemId}:notes`, async () => {
    const item = await Item.findById(itemId);
    if (!item || item.userId !== userId) {
      throw new AIError("VALIDATION_ERROR", "Document not found.", { statusCode: 404, retryable: false });
    }

    const docText = await getDocumentText(itemId, userId, DEFAULT_STUDY_TEXT_LIMIT);

    const systemPrompt =
      "You are a master academic researcher and note taker.\n" +
      "Transform the document text into comprehensive, beautifully structured Study Notes in GitHub Markdown.\n" +
      "Use headers (#, ##, ###), bold text, bullet lists, code blocks (if relevant), blockquotes for key insights, and a summary section.\n" +
      "Output ONLY the Markdown document string directly without enclosing in JSON wrappers.";

    const userPrompt = `Document Title: ${item.title}\nDocument Content:\n${docText}`;

    const response = await complete({
      task: "study_generation",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      maxTokens: 2200,
      timeoutMs: 35000,
    });

    const markdownContent = response.text;
    if (!markdownContent) {
      throw new AIError("PROVIDER_UNAVAILABLE", "AI returned empty study notes.", {
        statusCode: 502,
        retryable: true,
      });
    }

    const note = await Note.create({
      userId,
      itemId: item._id,
      title: `Study Notes: ${item.title}`,
      content: markdownContent,
      tags: item.tags || [],
    });

    await logActivity(
      userId,
      "note_created",
      `Generated Markdown study notes for "${item.title}"`,
      itemId
    );

    return note;
  });
}
