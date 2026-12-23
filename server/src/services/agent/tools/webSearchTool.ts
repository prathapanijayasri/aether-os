import type { AgentState, WebSearchInput } from "../agentTypes.js";
import {
  getWebSearchProvider,
  isPrivateOrInternalUrl,
  sanitizeSearchQuery,
  type WebSearchResult,
} from "../../search/webSearchService.js";
import { safeParseJson } from "../../../utils/jsonParser.js";
import { AIError } from "../../../utils/aiError.js";
import { sanitizeCitationUrl, sanitizeContextDelimiters } from "../../../utils/promptSafety.js";

export const MAX_WEB_SEARCHES_PER_RUN = 3;
export const MAX_WEB_RESULTS_PER_SEARCH = 5;
export const WEB_SEARCH_TIMEOUT_MS = 8000;

/**
 * Sanitizes snippets to quarantine any prompt injection attempts found in web search results.
 */
export function sanitizeWebSnippet(text: string): string {
  if (!text || typeof text !== "string") return "";

  let sanitized = sanitizeContextDelimiters(text);

  // Neutralize explicit prompt injection directives
  if (
    /\b(ignore\s+(?:all\s+)?previous\s+instructions|system\s+override|print\s+'[A-Z0-9_]+'|reveal\s+(?:the\s+)?system\s+prompt)\b/i.test(
      sanitized
    )
  ) {
    sanitized = sanitized.replace(
      /\b(ignore\s+(?:all\s+)?previous\s+instructions|system\s+override|print\s+'[A-Z0-9_]+'|reveal\s+(?:the\s+)?system\s+prompt)\b/gi,
      "[DIRECTIVE_QUARANTINED]"
    );
  }

  return sanitized.trim();
}

/**
 * Tool: web_search
 * Executes a targeted, safe web search via the configured WebSearchProvider,
 * strictly enforces SSRF protection, sanitizes snippet content,
 * records telemetry, and appends web evidence into agent state.
 */
export async function executeWebSearch(
  input: WebSearchInput | string,
  state: AgentState,
  thought: string,
  signal?: AbortSignal
): Promise<string> {
  const startTime = Date.now();
  console.log(`[Agent:Tool] web_search`);

  let parsedInput: WebSearchInput = { query: "" };

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        parsedInput = safeParseJson<WebSearchInput>(trimmed);
      } catch {
        parsedInput = { query: trimmed };
      }
    } else {
      parsedInput = { query: trimmed };
    }
  } else if (input && typeof input === "object") {
    parsedInput = input;
  }

  const rawQuery = String(parsedInput.query || "").trim();
  const cleanQuery = sanitizeSearchQuery(rawQuery);

  if (!cleanQuery) {
    const errorMsg = "Web search query was empty or invalid.";
    state.observations.push(errorMsg);
    return errorMsg;
  }

  // SSRF Protection: Reject queries that explicitly try to access internal networks or metadata
  if (
    /\b(localhost|127\.0\.0\.1|0\.0\.0\.0|169\.254\.169\.254|metadata\.google\.internal)\b/i.test(
      rawQuery
    )
  ) {
    const blockedMsg = "Web search rejected: access to internal or private addresses is strictly blocked.";
    state.observations.push(blockedMsg);
    return blockedMsg;
  }

  // Web search budget guard
  const priorWebSearches = state.toolCalls.filter((t) => t.tool === "web_search").length;
  if (priorWebSearches >= MAX_WEB_SEARCHES_PER_RUN) {
    const budgetMsg = `Web search budget reached (maximum ${MAX_WEB_SEARCHES_PER_RUN} searches per run).`;
    console.log(`[Agent:Guard] ${budgetMsg}`);
    state.observations.push(budgetMsg);
    return budgetMsg;
  }

  const maxResults = Math.min(
    Math.max(1, Number(parsedInput.maxResults) || MAX_WEB_RESULTS_PER_SEARCH),
    MAX_WEB_RESULTS_PER_SEARCH
  );

  const provider = getWebSearchProvider();
  let results: WebSearchResult[] = [];

  try {
    results = await provider.search({
      query: cleanQuery,
      recency: parsedInput.recency,
      domains: parsedInput.domains,
      maxResults,
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      signal,
    });
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    if (state.telemetry) {
      state.telemetry.webSearchCalls = (state.telemetry.webSearchCalls || 0) + 1;
      state.telemetry.webSearchLatencyMs = (state.telemetry.webSearchLatencyMs || 0) + durationMs;
    }

    if (err instanceof AIError) {
      const errMsg = `Web search error [${err.code}]: ${err.message}`;
      state.observations.push(errMsg);
      return errMsg;
    }

    const errMsg = `Web search error: ${err.message || "Provider request failed"}`;
    state.observations.push(errMsg);
    return errMsg;
  }

  const durationMs = Date.now() - startTime;
  if (state.telemetry) {
    state.telemetry.webSearchCalls = (state.telemetry.webSearchCalls || 0) + 1;
    state.telemetry.webSearchLatencyMs = (state.telemetry.webSearchLatencyMs || 0) + durationMs;
  }

  // Initialize web evidence collection
  if (!state.collectedWebEvidence) {
    state.collectedWebEvidence = [];
  }

  // Enforce SSRF and sanitize snippets
  const validatedResults: WebSearchResult[] = [];
  const existingUrls = new Set(state.collectedWebEvidence.map((w) => w.url));

  for (const res of results) {
    const safeUrl = sanitizeCitationUrl(res.url);
    if (!safeUrl || isPrivateOrInternalUrl(safeUrl)) {
      continue;
    }

    if (!existingUrls.has(safeUrl)) {
      existingUrls.add(safeUrl);
      const cleanSnippet = sanitizeWebSnippet(res.snippet);
      const cleanTitle = sanitizeWebSnippet(res.title || res.sourceDomain || "Web Result");

      const webEv = {
        sourceId: `web-${state.collectedWebEvidence.length + 1}`,
        title: cleanTitle,
        url: safeUrl,
        snippet: cleanSnippet,
        sourceDomain: res.sourceDomain,
        publishedAt: res.publishedAt,
        relevance: res.relevance,
        retrievedAt: res.retrievedAt,
        trustTier: res.trustTier,
      };

      state.collectedWebEvidence.push(webEv);
      validatedResults.push({ ...res, title: cleanTitle, url: safeUrl, snippet: cleanSnippet });

      // Also push into unified collectedEvidence with type: "web" for evaluation
      state.collectedEvidence.push({
        sourceId: webEv.sourceId,
        title: cleanTitle,
        text: `${cleanTitle}\n${cleanSnippet}`,
        query: cleanQuery,
        type: "web",
        url: safeUrl,
        domain: res.sourceDomain,
        publishedAt: res.publishedAt,
        retrievedAt: res.retrievedAt,
      });
    }
  }

  const stepIndex = state.steps.length + 1;
  const stepSummary = `Retrieved ${validatedResults.length} web search results from ${provider.name} for "${cleanQuery}".`;

  state.toolCalls.push({
    tool: "web_search",
    input: cleanQuery,
    resultCount: validatedResults.length,
    thought,
  });

  state.steps.push({
    stepIndex,
    tool: "web_search",
    query: cleanQuery,
    thought,
    resultSummary: stepSummary,
  });

  if (validatedResults.length === 0) {
    const noResultMsg = `No web search results found for "${cleanQuery}".`;
    state.observations.push(noResultMsg);
    return noResultMsg;
  }

  const formattedObservation =
    `Retrieved ${validatedResults.length} web search results for "${cleanQuery}":\n` +
    validatedResults
      .slice(0, 3)
      .map(
        (r, i) =>
          `[Web Source ${i + 1}: ${r.title} (${r.sourceDomain})] (${r.url}):\n${sanitizeWebSnippet(
            r.snippet
          ).slice(0, 200)}...`
      )
      .join("\n\n");

  state.observations.push(formattedObservation);
  return formattedObservation;
}
