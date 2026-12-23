/**
 * Shared prompt-injection delimiter quarantine helpers.
 * Note: Delimiter sanitization reduces indirect prompt injection risk by hardening
 * trust boundaries; it cannot guarantee complete elimination against all adversarial text.
 */

const DELIMITER_PATTERNS: RegExp[] = [
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+RETRIEVED\s+KNOWLEDGE\s*===/gi,
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+RETRIEVED\s+EVIDENCE\s*===/gi,
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+EVIDENCE\s+PREVIEW\s*===/gi,
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+DOCUMENT\s+CONTENT\s*===/gi,
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+WEB\s+(?:CONTENT|EVIDENCE)\s*===/gi,
  /===\s*(?:BEGIN|END)\s+UNTRUSTED\s+GRAPH\s+EVIDENCE\s*===/gi,
  /===\s*(?:BEGIN|END)\s+USER\s+MEMORY\s+CONTEXT\s*===/gi,
  /===\s*(?:BEGIN|END)\s+TOOL\s+OBSERVATIONS\s*===/gi,
  /<\/?\s*user_memory\s*>/gi,
  /<\/?\s*untrusted_document_content\s*>/gi,
  /<\/?\s*system\s*>/gi,
];

/**
 * Neutralizes embedded or spoofed trust-boundary delimiters in untrusted text.
 */
export function sanitizeContextDelimiters(text: string): string {
  if (!text || typeof text !== "string") return "";
  let sanitized = text;
  for (const pattern of DELIMITER_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[DELIMITER_QUARANTINED]");
  }
  return sanitized;
}

/**
 * Validates that a URL uses only http: or https: before returning it as a citation link.
 */
export function sanitizeCitationUrl(url: unknown): string | undefined {
  if (!url || typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Checks whether the authenticated user's OWN original message (never retrieved data)
 * expresses explicit, non-interrogative intent to save, update, or delete a durable memory.
 */
export function isTrustedUserMemoryIntent(
  originalQuestion: string,
  action: "save" | "update" | "delete"
): boolean {
  if (!originalQuestion || typeof originalQuestion !== "string") return false;
  const q = originalQuestion.trim().toLowerCase();
  if (!q) return false;

  // Reject pure questions (e.g. "What is my goal?", "Do I prefer Java?", "Remember what I said?")
  // unless they explicitly issue an imperative remember/forget/update command.
  const isInterrogative =
    q.endsWith("?") ||
    /^(what|who|when|where|why|how|which|do|does|did|can|could|would|should|is|are)\b/.test(q);
  const hasExplicitImperative =
    /^(?:please\s+)?(?:remember\s+(?:that|my|to)|save\s+(?:this|my)\s+memory|forget\s+(?:that|my|about)|delete\s+(?:my\s+)?memory|remove\s+(?:my\s+)?memory|update\s+(?:my\s+)?memory)\b/.test(
      q
    );
  if (isInterrogative && !hasExplicitImperative) {
    return false;
  }

  if (action === "save") {
    return /\b(remember\s+that|remember\s+to|remember\s+my|keep\s+in\s+mind|save\s+(?:this\s+|my\s+)?memory|note\s+that\s+i|i\s+prefer\b|my\s+preference\s+is\b|my\s+goal\s+is\b|i\s+am\s+working\s+on\b|i'm\s+working\s+on\b|my\s+main\s+project\s+is\b|we\s+decided\s+(?:to|on|that)\b|i\s+switched\s+to\b)\b/i.test(
      q
    );
  }
  if (action === "update") {
    return /\b(update\s+(?:my\s+)?memory|change\s+my\s+(?:memory|preference|goal|project)|actually\s+i\s+(?:prefer|use)|i\s+switched\s+to|no\s+longer\s+(?:prefer|use))\b/i.test(
      q
    );
  }
  return /\b(forget\s+that|forget\s+my|forget\s+about|delete\s+(?:my\s+)?memory|remove\s+(?:my\s+)?memory|erase\s+(?:my\s+)?memory|stop\s+remembering)\b/i.test(
    q
  );
}
