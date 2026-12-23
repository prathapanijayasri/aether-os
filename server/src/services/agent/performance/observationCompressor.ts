/**
 * Phase 10: Observation Compression Engine
 *
 * Deterministically compresses tool observations before appending to agent state
 * or prompting the reasoning core.
 *
 * Preserves:
 * - Result identity and source IDs (e.g. itemId, chunkId, memoryId, URLs)
 * - Key facts, entities, and numeric values
 * - Confidence scores, errors, and status summaries
 * - Provenance metadata
 *
 * Strips:
 * - Duplicate text and repeated snippets
 * - Redundant JSON keys and raw database internal fields
 * - Verbose error stack traces (preserving the core error message)
 *
 * NEVER invents facts.
 */

import { complete } from "../../ai/llmClient.js";
import { PROMPT_VERSIONS } from "../../ai/promptVersions.js";
import { estimateTokens, truncateToBudget } from "./contextBudget.js";

export interface CompressionOptions {
  maxTokens?: number;
  useLlmIfExceedsTokens?: number;
  preserveErrors?: boolean;
  signal?: AbortSignal;
}

/**
 * Extracts and preserves provenance identifiers from raw text or objects.
 */
export function extractProvenanceIds(input: any): string[] {
  const ids = new Set<string>();
  if (!input) return [];

  const text = typeof input === "string" ? input : JSON.stringify(input);

  // Match Mongo ObjectIds (24 hex characters)
  const objectIdMatches = text.match(/[0-9a-fA-F]{24}/g);
  if (objectIdMatches) {
    for (const id of objectIdMatches) ids.add(id);
  }

  // Match URLs
  const urlMatches = text.match(/https?:\/\/[^\s"',;<>]+/g);
  if (urlMatches) {
    for (const u of urlMatches) ids.add(u);
  }

  // Match source / item IDs in common patterns (source-1, item_123, mem_456, chunk_789)
  const customIdMatches = text.match(/\b(source[-_]\w+|item[-_]\w+|mem[-_]\w+|chunk[-_]\w+)\b/gi);
  if (customIdMatches) {
    for (const id of customIdMatches) ids.add(id);
  }

  return Array.from(ids);
}

/**
 * Deterministically compresses raw tool output preserving facts and source identity.
 */
export function compressObservationDeterministic(rawOutput: any, maxTokens = 350): string {
  if (rawOutput === null || rawOutput === undefined) {
    return "Observation: (empty)";
  }

  let text = "";
  if (typeof rawOutput === "string") {
    text = rawOutput.trim();
  } else if (typeof rawOutput === "object") {
    // If it's an array of items, compact each element
    if (Array.isArray(rawOutput)) {
      const compactedItems = rawOutput.map((item, idx) => {
        if (typeof item === "string") return `[#${idx + 1}]: ${item.slice(0, 200)}`;
        const id = item.itemId || item._id || item.id || item.sourceId || `#${idx + 1}`;
        const title = item.title ? ` "${item.title}"` : "";
        const score = item.score !== undefined ? ` (score: ${item.score})` : "";
        const snippet = item.text || item.snippet || item.content || item.summary || JSON.stringify(item);
        return `[Source: ${id}${title}${score}]: ${String(snippet).slice(0, 220)}`;
      });
      text = compactedItems.join("\n");
    } else {
      // Pick key descriptive fields and discard internal Mongoose properties
      const picked: Record<string, any> = {};
      const priorityKeys = [
        "title",
        "name",
        "query",
        "error",
        "message",
        "status",
        "resultCount",
        "sufficient",
        "confidence",
        "evidenceQuality",
        "itemId",
        "_id",
        "url",
        "summary",
        "content",
        "entities",
        "relations",
      ];

      for (const k of priorityKeys) {
        if (k in rawOutput && rawOutput[k] !== undefined) {
          picked[k] = rawOutput[k];
        }
      }

      // If no priority keys found, shallow copy string/numeric fields
      if (Object.keys(picked).length === 0) {
        for (const [k, v] of Object.entries(rawOutput)) {
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
            picked[k] = v;
          }
        }
      }
      text = JSON.stringify(picked);
    }
  } else {
    text = String(rawOutput);
  }

  // Remove duplicate adjacent lines and collapse excessive whitespace
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const seenLines = new Set<string>();
  const dedupedLines: string[] = [];

  for (const line of lines) {
    if (!seenLines.has(line)) {
      seenLines.add(line);
      dedupedLines.push(line);
    }
  }

  const collapsedText = dedupedLines.join("\n");

  // Check token bound
  if (estimateTokens(collapsedText) <= maxTokens) {
    return collapsedText;
  }

  return truncateToBudget(collapsedText, maxTokens);
}

/**
 * Compresses tool observation, using fast LLM summarization ONLY if observation is exceptionally large
 * and deterministic reduction exceeds `useLlmIfExceedsTokens`.
 */
export async function compressObservation(
  rawOutput: any,
  options: CompressionOptions = {}
): Promise<string> {
  const maxTokens = options.maxTokens || 350;
  const llmThreshold = options.useLlmIfExceedsTokens || 1200;

  // 1. First attempt deterministic compression
  const deterministic = compressObservationDeterministic(rawOutput, maxTokens);
  const deterministicTokens = estimateTokens(deterministic);

  // If deterministic fits well within budget or LLM threshold not reached, return deterministic
  if (deterministicTokens <= maxTokens) {
    return deterministic;
  }

  const rawTokens = estimateTokens(typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput));
  if (rawTokens < llmThreshold) {
    return deterministic;
  }

  // 2. For exceptionally large outputs, use fast LLM summarization preserving provenance
  const preservedIds = extractProvenanceIds(rawOutput);
  const idFootnote = preservedIds.length > 0 ? `\nPreserved Identifiers: [${preservedIds.join(", ")}]` : "";

  try {
    const prompt =
      `Compress the following large tool observation into a factual summary under 120 words.\n` +
      `Preserve all entity names, numeric values, status flags, and source IDs.\n` +
      `Do NOT invent facts or add commentary.\n\n` +
      `OBSERVATION:\n${deterministic.slice(0, 2500)}`;

    const resp = await complete({
      task: "observation_compression",
      messages: [
        {
          role: "system",
          content:
            "You are an observation compressor for AetherOS Agent. Summarize factual tool output strictly without commentary. Version: " +
            PROMPT_VERSIONS.OBSERVATION_COMPRESSION,
        },
        { role: "user", content: prompt },
      ],
      maxTokens: 180,
      temperature: 0.1,
      signal: options.signal,
    });

    const summary = resp.text.trim();
    if (summary) {
      return `[Summary: ${summary}]${idFootnote}`;
    }
  } catch (err: any) {
    console.warn("[ObservationCompressor] LLM summarization bypassed, using deterministic truncation:", err.message);
  }

  return deterministic;
}
