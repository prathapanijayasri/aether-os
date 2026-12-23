import mongoose from "mongoose";

/**
 * Shared, dependency-free validation & escaping helpers for backend controllers.
 */

export const MAX_CHAT_QUESTION_LENGTH = 4000;
export const MAX_AGENT_PROMPT_LENGTH = 4000;
export const MAX_SEARCH_QUERY_LENGTH = 1000;
export const MAX_MEMORY_QUERY_LENGTH = 200;
export const MAX_MEMORY_CONTENT_LENGTH = 1000;
export const MAX_SCOPE_ID_LENGTH = 200;
export const MAX_ITEM_TITLE_LENGTH = 500;
export const MAX_URL_LENGTH = 2048;
export const MAX_TAGS_COUNT = 30;
export const MAX_TAG_LENGTH = 50;
export const MAX_SEARCH_LIMIT = 50;
export const MAX_ACTIVITY_LIMIT = 100;
export const MAX_GRAPH_QUERY_LENGTH = 200;

/**
 * Escapes all RegExp special characters so user input is matched literally.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Returns a single string param value if Express provides string | string[].
 */
export function getRouteParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return typeof value === "string" ? value : "";
}

/**
 * Strict MongoDB ObjectId validator (24-hex string).
 */
export function isValidObjectId(value: unknown): value is string {
  return typeof value === "string" && mongoose.Types.ObjectId.isValid(value) && /^[a-fA-F0-9]{24}$/.test(value);
}

/**
 * Parses a positive integer within [min, max].
 * Returns { ok: false } when explicitly provided but malformed or out of bounds.
 */
export function parseStrictBoundedInt(
  raw: unknown,
  defaultValue: number,
  min: number,
  max: number
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: defaultValue };
  }

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < min || raw > max) {
      return { ok: false, error: `Value must be an integer between ${min} and ${max}` };
    }
    return { ok: true, value: raw };
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, error: `Value must be an integer between ${min} and ${max}` };
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      return { ok: false, error: `Value must be an integer between ${min} and ${max}` };
    }
    return { ok: true, value: parsed };
  }

  return { ok: false, error: `Value must be an integer between ${min} and ${max}` };
}

/**
 * Validates and normalizes an array of tags for an item.
 */
export function validateItemTags(
  raw: unknown
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "tags must be an array of strings" };
  }
  if (raw.length > MAX_TAGS_COUNT) {
    return { ok: false, error: `A maximum of ${MAX_TAGS_COUNT} tags is allowed` };
  }

  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const entry of raw) {
    if (typeof entry !== "string") {
      return { ok: false, error: "Each tag must be a string" };
    }
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_TAG_LENGTH) {
      return { ok: false, error: `Each tag must be at most ${MAX_TAG_LENGTH} characters` };
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(trimmed);
    }
  }

  return { ok: true, value: cleaned };
}
