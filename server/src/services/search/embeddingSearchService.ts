import mongoose from "mongoose";
import Chunk from "../../models/Chunk.js";
import {
  generateEmbedding,
  getCompatibleEmbeddingVersions,
  validateEmbeddingVector,
  EMBEDDING_DIMENSIONS,
  type EmbeddingInputType,
} from "../ai/embeddingService.js";
import { AIError } from "../../utils/aiError.js";

export type RetrievalScoreSource = "vector" | "text" | "rrf";

export interface RetrievalScore {
  source: RetrievalScoreSource;
  value: number;
}

export interface SearchResult {
  _id?: string;
  chunkId?: string;
  text: string;
  score: number;
  scoreSource?: RetrievalScoreSource;
  retrievalScore?: RetrievalScore;
  itemId: string;
  matchType?: "vector" | "keyword" | "hybrid";
  metadata?: Record<string, any>;
}

export type SearchMode = "hybrid" | "vector" | "keyword";

export type RetrievalStatus =
  | "ok"
  | "degraded_keyword_only"
  | "degraded_vector_only";

export interface HybridSearchDiagnosticResult {
  results: SearchResult[];
  status: RetrievalStatus;
  vectorFailed: boolean;
  keywordFailed: boolean;
}

export interface HybridSearchOptions {
  signal?: AbortSignal;
  embedFn?: (
    text: string,
    opts?: { signal?: AbortSignal; inputType?: EmbeddingInputType }
  ) => Promise<number[]>;
}

/**
 * Executes hybrid, vector, or keyword retrieval with explicit infrastructure-failure
 * distinction:
 * - Both succeed (even with 0 matches) => status: "ok"
 * - Vector fails, keyword succeeds in hybrid mode => status: "degraded_keyword_only"
 * - Keyword fails, vector succeeds in hybrid mode => status: "degraded_vector_only"
 * - Both fail (or single requested mode fails) => throws sanitized AIError
 *
 * Preserves Atlas $vectorSearch + MongoDB $text + deterministic RRF (K=60),
 * 384-dim validation, and strict userId + optional itemId filtering.
 */
export async function hybridSearchWithDiagnostics(
  query: string,
  userId: string,
  limit: number = 5,
  mode: SearchMode = "hybrid",
  itemId?: string,
  options: HybridSearchOptions = {}
): Promise<HybridSearchDiagnosticResult> {
  if (!query || query.trim() === "") {
    throw new AIError("VALIDATION_ERROR", "Search query cannot be empty", { statusCode: 400 });
  }
  if (!userId || !userId.trim()) {
    throw new AIError("AUTH_ERROR", "userId is required for search", { statusCode: 401 });
  }

  const cleanQuery = query.trim();
  const embed = options.embedFn ?? ((q, o) => generateEmbedding(q, o));
  const hasValidItemId = Boolean(itemId && mongoose.Types.ObjectId.isValid(itemId));

  const compatibleVersions = getCompatibleEmbeddingVersions();

  // Compute exact cosine similarity over a user- and document-scoped chunk set
  // when Atlas vector_index is missing or still building.
  const runScopedCosineFallback = async (
    queryEmbedding: number[]
  ): Promise<SearchResult[]> => {
    if (!hasValidItemId) return [];
    const scopedChunks = await Chunk.find({
      userId,
      itemId: new mongoose.Types.ObjectId(itemId),
    })
      .select("_id text itemId embedding embeddingVersion")
      .limit(200)
      .lean();

    if (!scopedChunks || scopedChunks.length === 0) return [];

    const scored: SearchResult[] = [];
    for (const c of scopedChunks as any[]) {
      // Strict version check: never mix unversioned legacy or incompatible vectors in outage fallback
      if (!c.embeddingVersion || !compatibleVersions.has(String(c.embeddingVersion))) {
        continue;
      }
      const vec = c.embedding;
      if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) continue;
      let dot = 0;
      let normA = 0;
      let normB = 0;
      let valid = true;
      for (let i = 0; i < vec.length; i++) {
        const a = queryEmbedding[i];
        const b = vec[i];
        if (typeof b !== "number" || !Number.isFinite(b)) {
          valid = false;
          break;
        }
        dot += a * b;
        normA += a * a;
        normB += b * b;
      }
      if (!valid || normA === 0 || normB === 0) continue;
      const cosine = dot / (Math.sqrt(normA) * Math.sqrt(normB));
      const cid = c._id?.toString();
      scored.push({
        _id: cid,
        chunkId: cid,
        text: c.text,
        score: Number(cosine.toFixed(4)),
        scoreSource: "vector",
        retrievalScore: { source: "vector", value: Number(cosine.toFixed(4)) },
        itemId: c.itemId.toString(),
        matchType: "vector",
      });
    }

    if (scored.length > 0) {
      console.warn(
        `[HybridSearch] Atlas vector_index returned 0 hits; used scoped cosine fallback (${scored.length} chunks). Create Atlas Search index "vector_index" on collection "chunks" for global vector search.`
      );
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, limit * 4);
  };

  // 1. Vector Search branch
  const runVectorSearch = async (): Promise<{ ok: boolean; results: SearchResult[] }> => {
    try {
      const rawEmbedding = await embed(cleanQuery, {
        signal: options.signal,
        inputType: "query",
      });
      const queryEmbedding = validateEmbeddingVector(rawEmbedding, EMBEDDING_DIMENSIONS);

      const compatibleVersionList = Array.from(compatibleVersions);
      const vectorFilter: Record<string, any> = {
        userId,
        embeddingVersion: { $in: compatibleVersionList },
      };
      if (hasValidItemId) {
        vectorFilter.itemId = new mongoose.Types.ObjectId(itemId);
      }

      const buildPipeline = (filterObj: Record<string, any>, postMatchItemId?: boolean) => {
        const p: any[] = [
          {
            $vectorSearch: {
              index: "vector_index",
              path: "embedding",
              queryVector: queryEmbedding,
              numCandidates: 100,
              limit: limit * 4,
              filter: filterObj,
            },
          },
        ];

        if (postMatchItemId && hasValidItemId) {
          p.push({
            $match: {
              itemId: new mongoose.Types.ObjectId(itemId),
            },
          });
        }

        p.push({
          $project: {
            _id: 1,
            text: 1,
            itemId: 1,
            embeddingVersion: 1,
            score: { $meta: "vectorSearchScore" },
          },
        });

        return p;
      };

      let vectorResults: any[];
      try {
        vectorResults = await Chunk.aggregate(buildPipeline(vectorFilter));
      } catch (filterErr: any) {
        const msg = String(filterErr?.message || "");
        const isFilterFieldError =
          msg.includes("itemId") ||
          msg.includes("embeddingVersion") ||
          filterErr?.codeName === "IndexNotFound";
        if (hasValidItemId && isFilterFieldError) {
          console.warn(
            "[HybridSearch] Atlas Vector Search fallback to userId filter + post-match. Ensure 'itemId' and 'embeddingVersion' (type: filter) exist in vector_index."
          );
          vectorResults = await Chunk.aggregate(buildPipeline({ userId }, true));
        } else {
          // Bounded outage fallback for legitimate Atlas errors on scoped documents
          if (hasValidItemId) {
            console.warn(
              `[HybridSearch] Atlas $vectorSearch error (${filterErr?.name || "AtlasError"}); attempting scoped cosine outage fallback.`
            );
            const fallbackResults = await runScopedCosineFallback(queryEmbedding);
            if (fallbackResults.length > 0) {
              return { ok: true, results: fallbackResults };
            }
          }
          throw filterErr;
        }
      }

      // Secondary guard after Atlas pre-filter: reject any explicitly incompatible embeddingVersion
      const filteredVectorResults = (vectorResults || []).filter((r) => {
        if (!r?.embeddingVersion) return true;
        return compatibleVersions.has(String(r.embeddingVersion));
      });
      const skippedCount = (vectorResults || []).length - filteredVectorResults.length;
      if (skippedCount > 0) {
        console.warn(
          `[HybridSearch] Excluded ${skippedCount} vector hit(s) with incompatible embeddingVersion`
        );
      }

      return {
        ok: true,
        results: filteredVectorResults.map((r) => {
          const cid = r._id?.toString();
          return {
            _id: cid,
            chunkId: cid,
            text: r.text,
            score: r.score,
            scoreSource: "vector" as const,
            retrievalScore: { source: "vector" as const, value: r.score },
            itemId: r.itemId.toString(),
            matchType: "vector" as const,
          };
        }),
      };
    } catch (err: any) {
      if (options.signal?.aborted || err?.code === "CLIENT_ABORTED") {
        throw err;
      }
      console.warn("[HybridSearch] Vector search unavailable:", err?.name || "VectorSearchError");
      return { ok: false, results: [] };
    }
  };

  // 2. Keyword Search branch (MongoDB native $text search with textScore ranking)
  const runKeywordSearch = async (): Promise<{ ok: boolean; results: SearchResult[] }> => {
    try {
      const keywordQuery: Record<string, any> = {
        userId,
        $text: {
          $search: cleanQuery,
        },
      };

      if (hasValidItemId) {
        keywordQuery.itemId = new mongoose.Types.ObjectId(itemId);
      }

      const keywordChunks = await Chunk.find(
        keywordQuery,
        { score: { $meta: "textScore" } }
      )
        .sort({ score: { $meta: "textScore" } })
        .limit(limit * 2)
        .lean();

      return {
        ok: true,
        results: (keywordChunks || []).map((c: any) => {
          const cid = c._id?.toString();
          const scoreVal = typeof c.score === "number" ? c.score : 0;
          return {
            _id: cid,
            chunkId: cid,
            text: c.text,
            score: scoreVal,
            scoreSource: "text" as const,
            retrievalScore: { source: "text" as const, value: scoreVal },
            itemId: c.itemId.toString(),
            matchType: "keyword" as const,
          };
        }),
      };
    } catch (err: any) {
      console.warn("[HybridSearch] Keyword search unavailable:", err?.name || "KeywordSearchError");
      return { ok: false, results: [] };
    }
  };

  if (mode === "vector") {
    const vectorOutcome = await runVectorSearch();
    if (!vectorOutcome.ok) {
      throw new AIError("DATABASE_ERROR", "Vector retrieval is temporarily unavailable.", {
        statusCode: 503,
        retryable: true,
      });
    }
    return {
      results: vectorOutcome.results.slice(0, limit),
      status: "ok",
      vectorFailed: false,
      keywordFailed: false,
    };
  }

  if (mode === "keyword") {
    const keywordOutcome = await runKeywordSearch();
    if (!keywordOutcome.ok) {
      throw new AIError("DATABASE_ERROR", "Keyword retrieval is temporarily unavailable.", {
        statusCode: 503,
        retryable: true,
      });
    }
    return {
      results: keywordOutcome.results.slice(0, limit),
      status: "ok",
      vectorFailed: false,
      keywordFailed: false,
    };
  }

  // Hybrid Mode: Run vector and keyword searches in parallel
  const [vectorOutcome, keywordOutcome] = await Promise.all([runVectorSearch(), runKeywordSearch()]);

  if (!vectorOutcome.ok && !keywordOutcome.ok) {
    throw new AIError("DATABASE_ERROR", "Knowledge retrieval is temporarily unavailable.", {
      statusCode: 503,
      retryable: true,
    });
  }

  const status: RetrievalStatus = !vectorOutcome.ok
    ? "degraded_keyword_only"
    : !keywordOutcome.ok
      ? "degraded_vector_only"
      : "ok";

  // Reciprocal Rank Fusion (RRF) with deterministic tie-breaking
  const RRF_K = 60;
  const scoreMap = new Map<
    string,
    { key: string; result: SearchResult; score: number; isVector: boolean; isKeyword: boolean }
  >();

  vectorOutcome.results.forEach((res, rank) => {
    const key = res._id || `${res.itemId}_${res.text}`;
    const rrfScore = 1 / (RRF_K + rank + 1);
    scoreMap.set(key, { key, result: res, score: rrfScore, isVector: true, isKeyword: false });
  });

  keywordOutcome.results.forEach((res, rank) => {
    const key = res._id || `${res.itemId}_${res.text}`;
    const rrfScore = 1 / (RRF_K + rank + 1);
    const existing = scoreMap.get(key);
    if (existing) {
      existing.score += rrfScore;
      existing.isKeyword = true;
    } else {
      scoreMap.set(key, { key, result: res, score: rrfScore, isVector: false, isKeyword: true });
    }
  });

  const merged = Array.from(scoreMap.values())
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.key.localeCompare(b.key)))
    .slice(0, limit)
    .map((item) => ({
      ...item.result,
      score: Number(item.score.toFixed(4)),
      scoreSource: "rrf" as const,
      retrievalScore: { source: "rrf" as const, value: Number(item.score.toFixed(4)) },
      matchType: (item.isVector && item.isKeyword
        ? "hybrid"
        : item.isVector
          ? "vector"
          : "keyword") as "hybrid" | "vector" | "keyword",
    }));

  return {
    results: merged,
    status,
    vectorFailed: !vectorOutcome.ok,
    keywordFailed: !keywordOutcome.ok,
  };
}

/**
 * Retrieves representative ordered passages strictly scoped to one user-owned document
 * for summary/overview requests where generic keyword/similarity matching can miss.
 */
export async function getDocumentOverviewChunks(
  itemId: string,
  userId: string,
  limit: number = 5
): Promise<SearchResult[]> {
  if (!userId || !userId.trim() || !mongoose.Types.ObjectId.isValid(itemId)) {
    return [];
  }

  const allChunks = await Chunk.find({
    userId,
    itemId: new mongoose.Types.ObjectId(itemId),
  })
    .sort({ chunkIndex: 1 })
    .select("_id text itemId chunkIndex")
    .lean();

  if (!allChunks || allChunks.length === 0) {
    return [];
  }

  const safeLimit = Math.max(1, Math.min(limit, allChunks.length));
  const selectedIndices: number[] = [];
  if (safeLimit === allChunks.length) {
    for (let i = 0; i < allChunks.length; i++) selectedIndices.push(i);
  } else {
    for (let i = 0; i < safeLimit; i++) {
      const idx = Math.round((i * (allChunks.length - 1)) / Math.max(1, safeLimit - 1));
      if (!selectedIndices.includes(idx)) selectedIndices.push(idx);
    }
  }

  return selectedIndices.map((idx) => {
    const c: any = allChunks[idx];
    const cid = c._id?.toString();
    return {
      _id: cid,
      chunkId: cid,
      text: c.text,
      score: 1.0,
      scoreSource: "text" as const,
      retrievalScore: { source: "text" as const, value: 1.0 },
      itemId: c.itemId.toString(),
      matchType: "keyword" as const,
    };
  });
}

/**
 * Searches user knowledge with optional mode:
 * - "vector": Atlas Vector Search using embeddings
 * - "keyword": MongoDB text ranking on chunk text
 * - "hybrid": Combines vector and keyword search using Reciprocal Rank Fusion (RRF)
 */
export async function hybridSearchUserKnowledge(
  query: string,
  userId: string,
  limit: number = 5,
  mode: SearchMode = "hybrid",
  itemId?: string,
  options: HybridSearchOptions = {}
): Promise<SearchResult[]> {
  const diagnostic = await hybridSearchWithDiagnostics(query, userId, limit, mode, itemId, options);
  return diagnostic.results;
}

/**
 * Backwards compatible export mapping to hybridSearchUserKnowledge
 */
export async function searchUserKnowledge(
  query: string,
  userId: string,
  limit: number = 5,
  itemId?: string,
  options: HybridSearchOptions = {}
): Promise<SearchResult[]> {
  return hybridSearchUserKnowledge(query, userId, limit, "hybrid", itemId, options);
}
