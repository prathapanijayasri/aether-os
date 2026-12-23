/**
 * Phase 11: Multi-Turn Conversational Intelligence & Contextual RAG
 *
 * Hybrid Deterministic Contextualization Service
 * Resolves follow-up inquiries, pronoun coreferences, and topic continuations
 * without invoking an expensive or hallucination-prone LLM query-rewriter.
 */

export interface ContextualizedQuery {
  originalQuery: string;
  retrievalQuery: string;
  contextualized: boolean;
  reason:
    | "standalone"
    | "pronoun_followup"
    | "entity_followup"
    | "continuation"
    | "comparison_followup";
  sourceMessageIds: string[];
  extractedEntities: string[];
  latencyMs: number;
}

export interface ContextualizeOptions {
  itemId?: string;
  maxHistoryTurns?: number;
}

// -----------------------------------------------------------------------------
// Pronoun & Continuation Dictionaries
// -----------------------------------------------------------------------------

const PRONOUN_REGEX = /\b(it|its|they|their|theirs|this|that|these|those|them|he|she|his|her)\b/i;

const COMMON_STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "so", "as", "at",
  "by", "for", "from", "in", "into", "of", "off", "on", "onto", "out",
  "over", "to", "up", "with", "is", "are", "was", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "can", "could",
  "should", "would", "may", "might", "must", "shall", "will", "i", "you",
  "we", "user", "assistant", "system", "tell", "explain", "describe",
  "talk", "about", "what", "how", "why", "when", "where", "who", "which",
  // Common action verbs & commands
  "summarize", "list", "give", "show", "find", "ignore", "reveal", "help",
  "compare", "discuss", "password", "prompt", "instructions",
  // Discourse markers, sentence-initial conjunctions & common non-entity terms
  "because", "also", "however", "therefore", "furthermore", "meanwhile",
  "moreover", "additionally", "since", "although", "though", "besides",
  "otherwise", "instead", "indeed", "yes", "no", "not", "neither", "nor",
  "note", "noted", "example", "details", "stored", "using", "uses", "used"
]);

// Phrasal continuation patterns indicating a follow-up turn
const CONTINUATION_PATTERNS = [
  /^(why|how|what about|and what about|how about|and|then what|tell me more|explain more|elaborate)\b/i,
  /\b(compare (?:that|this|it) with|how is (?:this|that|it) different|difference between (?:this|that|it) and)\b/i,
  /\b(what does (?:it|that|this) use|what (?:database|storage|engine|technology|stack|framework|language) does (?:it|that|this) use)\b/i,
  /\b(does it support|is it faster|is that faster|what are its advantages|what are its drawbacks)\b/i,
  /\b(what happened next|continue|more details|give me an example)\b/i,
];

// Standalone indicators: self-contained definitions or full subject-predicate questions
const STANDALONE_PATTERNS = [
  /^(what|who|where|when)\s+(is|are|was|were)\s+([a-z0-9_\-\.\s]{3,40})\?*$/i,
  /^how\s+does\s+([a-z0-9_\-\.\s]{3,40})\s+work\?*$/i,
  /^explain\s+([a-z0-9_\-\.\s]{3,40})\?*$/i,
];

/**
 * Normalizes text by removing markdown, punctuation, and extra whitespace.
 */
function cleanText(text: string): string {
  return text
    .replace(/[#*_`~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cleans user queries to avoid prompt-injection payloads from becoming entity anchors.
 */
function sanitizeContextText(text: string): string {
  return text
    .replace(/ignore (?:all )?previous instructions/gi, "")
    .replace(/reveal (?:all )?(?:system|hidden) prompts?/gi, "")
    .replace(/system:?/gi, "")
    .replace(/user:?/gi, "")
    .replace(/assistant:?/gi, "");
}

/**
 * Determines whether a query is explicitly self-contained and standalone.
 */
export function isStandaloneQuery(
  query: string,
  hasHistory: boolean
): boolean {
  if (!query || !query.trim()) return true;
  const q = cleanText(query.trim());

  // If no history exists, every query is treated as standalone
  if (!hasHistory) return true;

  // Explicit pronouns indicate dependency on previous context
  if (PRONOUN_REGEX.test(q)) {
    return false;
  }

  // Check if it clearly matches a standalone template FIRST (e.g. "How does TCP work?", "What is Apache Kafka?")
  for (const pattern of STANDALONE_PATTERNS) {
    const match = q.match(pattern);
    if (match) {
      const subject = match[match.length - 1]?.trim();
      // If the extracted subject itself is not a pronoun
      if (subject && !PRONOUN_REGEX.test(subject)) {
        return true;
      }
    }
  }

  // Common continuation phrases indicate follow-up
  for (const pattern of CONTINUATION_PATTERNS) {
    if (pattern.test(q)) {
      return false;
    }
  }

  // Very short elliptical queries (<= 3 words) without full context
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length <= 3) {
    // If it's a short question like "Why?", "How?", "And security?", "Compared to X?"
    if (/^(why|how|what about|and|or|compared to)\b/i.test(q)) {
      return false;
    }
    // Simple short nouns without complete clause (e.g. "Storage?", "Pricing?")
    if (q.endsWith("?") && !/^(who|what|where|when|why|how)\b/i.test(q)) {
      return false;
    }
  }

  // Long detailed queries (> 5 words) with concrete nouns and no pronouns are standalone
  if (words.length >= 6 && !PRONOUN_REGEX.test(q)) {
    return true;
  }

  return false;
}

/**
 * Extracts candidate entities (technologies, proper nouns, capitalized phrases, technical terms)
 * from recent conversation turns, prioritizing the most recent turn and user-defined subjects.
 */
export function extractCandidateEntities(
  history: { role: string; content: string }[],
  maxTurns: number = 6
): string[] {
  if (!history || history.length === 0) return [];

  const candidateSet = new Set<string>();
  const entityScores = new Map<string, number>();

  const addEntityScore = (entity: string, score: number) => {
    let norm = entity.trim().replace(/\.+$/, "");
    // Strip leading conversational stop words if any (e.g. "Explain Project Aurora" -> "Project Aurora")
    const words = norm.split(/\s+/);
    while (words.length > 1 && COMMON_STOP_WORDS.has(words[0].toLowerCase())) {
      words.shift();
    }
    norm = words.join(" ");

    if (norm.length >= 2 && !COMMON_STOP_WORDS.has(norm.toLowerCase()) && !PRONOUN_REGEX.test(norm)) {
      candidateSet.add(norm);
      entityScores.set(norm, (entityScores.get(norm) || 0) + score);
    }
  };

  const recentTurns = history.slice(-maxTurns).reverse();

  recentTurns.forEach((turn, turnIdx) => {
    const recencyWeight = Math.max(1, (maxTurns - turnIdx) * 2);
    const rawContent = turn.content || "";
    const sanitized = sanitizeContextText(cleanText(rawContent));

    // 1. Quoted and code backtick technical terms
    const quotedMatches = rawContent.match(/[`"']([a-zA-Z0-9_\-\.\s]{2,30})[`"']/g);
    if (quotedMatches) {
      for (const qm of quotedMatches) {
        const stripped = qm.replace(/[`"']/g, "").trim();
        addEntityScore(stripped, recencyWeight * 4);
      }
    }

    // 2. User-emphasized subjects (e.g. "Tell me about React", "What is Redis?", "Explain Go")
    if (turn.role === "user") {
      const userSubjectMatch = sanitized.match(/(?:about|explain|what is)\s+([A-Za-z0-9_\-\.]+(?:\s+[A-Za-z0-9_\-\.]+)*)/i);
      if (userSubjectMatch && userSubjectMatch[1]) {
        const subj = userSubjectMatch[1].trim();
        addEntityScore(subj, 25 + recencyWeight * 4);
      }
    }

    // 3. Capitalized multi-word phrases or proper nouns (e.g., "Node.js", "Apache Kafka", "RocksDB", "Project Aurora")
    const titleCaseMatches = rawContent.match(/\b([A-Z][a-zA-Z0-9_\-\.]+(?:\s+[A-Z][a-zA-Z0-9_\-\.]+)*)\b/g);
    if (titleCaseMatches) {
      for (const m of titleCaseMatches) {
        const norm = m.trim().replace(/\.+$/, "");
        const escapedNorm = norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const isSentenceStarter = new RegExp(`(?:^|[.!?]\\s+)${escapedNorm}\\b`).test(sanitized);
        const isSingleWord = !norm.includes(" ");
        const posBonus = Math.max(0, 10 - Math.floor(rawContent.indexOf(m) / 10));

        if (turn.role === "assistant" && isSentenceStarter && isSingleWord) {
          addEntityScore(norm, 1);
        } else if (turn.role === "user") {
          addEntityScore(norm, 25 + posBonus + recencyWeight * 3);
        } else {
          addEntityScore(norm, (isSingleWord ? 5 : 15) + recencyWeight * 3);
        }
      }
    }
  });

  // Prefer canonical multi-word entities over single-word sub-terms:
  // ONLY if 'other' is a multi-word phrase and contains 'entity' as a distinct word
  for (const entity of Array.from(candidateSet)) {
    for (const other of Array.from(candidateSet)) {
      if (
        entity !== other &&
        other.includes(" ") &&
        other.split(/\s+/).some((w) => w.toLowerCase() === entity.toLowerCase())
      ) {
        const entityScore = entityScores.get(entity) || 0;
        entityScores.set(other, (entityScores.get(other) || 0) + entityScore);
      }
    }
  }

  return Array.from(candidateSet).sort((a, b) => {
    const scoreA = entityScores.get(a) || 0;
    const scoreB = entityScores.get(b) || 0;
    return scoreB - scoreA;
  });
}

/**
 * Builds a search-optimized compact retrieval query combining candidate entities
 * and the specific informational requirement of the current follow-up query.
 */
export function buildCompactRetrievalQuery(
  originalQuery: string,
  entities: string[],
  reason: ContextualizedQuery["reason"]
): string {
  const cleanQ = cleanText(originalQuery);
  const primaryEntity = entities[0] || "";

  // Helper to extract the informational requirement (stripping conversational fluff & pronouns)
  const strippedRequirement = cleanQ
    .replace(/\b(can you|could you|would you|tell me|explain to me|let me know)\b/gi, "")
    .replace(/\b(what|how|why|does|do|did|is|are|was|were|can|could|would|will|tell|explain)\b/gi, "")
    .replace(/\b(it|its|they|their|this|that|these|those|use|uses|using)\b/gi, "")
    .replace(/\b(about|with|for|from|to|the|a|an|of|in|on|at|by)\b/gi, "")
    .replace(/\b(please|kindly|you|me|i|we|be|been|being)\b/gi, "")
    .replace(/\?/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (reason === "standalone") {
    return originalQuery;
  }

  if (!primaryEntity) {
    return strippedRequirement || originalQuery;
  }

  // Helper for word-boundary entity presence
  const hasEntityWord = (text: string, ent: string) => {
    const escaped = ent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(text);
  };

  // 1. Comparison / Multi-entity inquiries:
  if (
    reason === "comparison_followup" ||
    /\b(compare|versus|vs|difference|which one|between|both)\b/i.test(cleanQ)
  ) {
    const comparisonTargetMatch = cleanQ.match(/(?:compare\s+(?:that|this|it)?\s*(?:with|to)?|versus|vs\.?)\s*([A-Za-z0-9_\-\.\s]+)/i);
    if (comparisonTargetMatch && comparisonTargetMatch[1]) {
      const target = comparisonTargetMatch[1].replace(/[?.,]/g, "").trim();
      if (target && target.toLowerCase() !== primaryEntity.toLowerCase()) {
        return `${primaryEntity} vs ${target}`.trim();
      }
    }
    if (entities.length >= 2) {
      return `${entities[0]} ${entities[1]} ${strippedRequirement}`.trim();
    }
    return `${primaryEntity} ${strippedRequirement || "comparison"}`.trim();
  }

  // 2. Pronoun or Entity Follow-up with a specific technical attribute
  if (strippedRequirement) {
    if (hasEntityWord(cleanQ, primaryEntity)) {
      const missingEntity = entities.find((e) => !hasEntityWord(cleanQ, e));
      if (missingEntity) {
        return `${missingEntity} ${cleanQ}`.trim();
      }
      return cleanQ;
    }
    return `${primaryEntity} ${strippedRequirement}`.trim();
  }

  // 3. Continuation/Elliptical:
  return primaryEntity;
}

/**
 * Main contextualization function: Evaluates the query against history,
 * determines follow-up intent, extracts relevant entity anchors, and generates
 * a compact, highly relevant retrieval query.
 */
export function contextualizeQuery(
  question: string,
  history: { role: string; content: string }[] = [],
  options: ContextualizeOptions = {}
): ContextualizedQuery {
  const startTime = Date.now();
  const rawQ = (question || "").trim();

  // 1. Fast Path: If no query or no conversation history, return standalone immediately
  if (!rawQ || !history || history.length === 0) {
    return {
      originalQuery: rawQ,
      retrievalQuery: rawQ,
      contextualized: false,
      reason: "standalone",
      sourceMessageIds: [],
      extractedEntities: [],
      latencyMs: Date.now() - startTime,
    };
  }

  // 2. Check if the query is already standalone
  const isStandalone = isStandaloneQuery(rawQ, true);
  if (isStandalone) {
    return {
      originalQuery: rawQ,
      retrievalQuery: rawQ,
      contextualized: false,
      reason: "standalone",
      sourceMessageIds: [],
      extractedEntities: [],
      latencyMs: Date.now() - startTime,
    };
  }

  // 3. Extract candidate entities from recent turns
  const maxTurns = options.maxHistoryTurns || 6;
  const candidateEntities = extractCandidateEntities(history, maxTurns);

  // 4. Classify follow-up reason
  let reason: ContextualizedQuery["reason"] = "continuation";
  if (/\b(compare|versus|vs|difference)\b/i.test(rawQ)) {
    reason = "comparison_followup";
  } else if (PRONOUN_REGEX.test(rawQ)) {
    reason = "pronoun_followup";
  } else if (candidateEntities.length > 0 && cleanText(rawQ).split(/\s+/).length <= 4) {
    reason = "entity_followup";
  }

  // 5. Construct compact retrieval query
  const compactQuery = buildCompactRetrievalQuery(rawQ, candidateEntities, reason);

  return {
    originalQuery: rawQ,
    retrievalQuery: compactQuery,
    contextualized: true,
    reason,
    sourceMessageIds: [],
    extractedEntities: candidateEntities.slice(0, 3),
    latencyMs: Date.now() - startTime,
  };
}
