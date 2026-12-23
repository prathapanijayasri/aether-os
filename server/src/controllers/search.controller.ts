import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { hybridSearchUserKnowledge, SearchMode } from "../services/search/embeddingSearchService.js";
import {
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_QUERY_LENGTH,
  parseStrictBoundedInt,
} from "../utils/validation.js";

/**
 * Handles hybrid, vector, or keyword search requests over the user's knowledge base.
 */
export const search = async (req: Request, res: Response) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { query, mode, limit } = req.body ?? {};
    if (!query || typeof query !== "string" || !query.trim()) {
      return res.status(400).json({ success: false, error: "query string is required" });
    }
    const cleanQuery = query.trim();
    if (cleanQuery.length > MAX_SEARCH_QUERY_LENGTH) {
      return res.status(400).json({
        success: false,
        error: `query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters`,
      });
    }

    if (mode !== undefined && (typeof mode !== "string" || !["hybrid", "vector", "keyword"].includes(mode))) {
      return res.status(400).json({ success: false, error: "Invalid search mode" });
    }
    const searchMode: SearchMode = (mode as SearchMode) || "hybrid";

    const parsedLimit = parseStrictBoundedInt(limit, 10, 1, MAX_SEARCH_LIMIT);
    if (!parsedLimit.ok) {
      return res.status(400).json({ success: false, error: `limit: ${parsedLimit.error}` });
    }

    const results = await hybridSearchUserKnowledge(cleanQuery, userId, parsedLimit.value, searchMode);

    return res.status(200).json({
      success: true,
      mode: searchMode,
      results,
    });
  } catch (error: any) {
    console.error("Search controller error:", error?.name || "SearchError");
    return res.status(500).json({
      success: false,
      error: "An unexpected error occurred during search",
    });
  }
};
