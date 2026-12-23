import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { getKnowledgeGraph } from "../services/ai/graphService.js";
import KnowledgeEntity from "../models/knowledgeEntity.model.js";
import { traverseGraph } from "../services/knowledgeGraph/graphTraversalService.js";
import { searchKnowledgeGraph } from "../services/knowledgeGraph/graphSearchService.js";
import {
  escapeRegex,
  getRouteParam,
  isValidObjectId,
  MAX_GRAPH_QUERY_LENGTH,
  parseStrictBoundedInt,
} from "../utils/validation.js";

const VALID_DIRECTIONS = new Set(["in", "out", "both"]);

// GET /api/graph (Backward-compatible interactive visualization endpoint)
export const getGraphData = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const graph = await getKnowledgeGraph(userId);
    return res.status(200).json({ success: true, data: graph });
  } catch (err: any) {
    console.error("getGraphData error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to build knowledge graph" });
  }
};

// GET /api/knowledge-graph/entities
export const listEntities = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const { type, query, limit, page } = req.query;
    const filter: any = { userId, status: "active" };

    if (type !== undefined) {
      if (typeof type !== "string" || type.trim().length > 60) {
        return res.status(400).json({ success: false, error: "Invalid entity type filter" });
      }
      if (type.trim()) {
        filter.entityType = type.trim().toLowerCase();
      }
    }
    if (query !== undefined) {
      if (typeof query !== "string" || query.trim().length > MAX_GRAPH_QUERY_LENGTH) {
        return res.status(400).json({ success: false, error: "Invalid query filter" });
      }
      const trimmed = query.trim();
      if (trimmed) {
        const escaped = escapeRegex(trimmed);
        filter.$or = [
          { canonicalName: { $regex: escaped, $options: "i" } },
          { aliases: { $elemMatch: { $regex: escaped, $options: "i" } } },
        ];
      }
    }

    const parsedLimit = parseStrictBoundedInt(limit, 50, 1, 100);
    if (!parsedLimit.ok) {
      return res.status(400).json({ success: false, error: `limit: ${parsedLimit.error}` });
    }
    const parsedPage = parseStrictBoundedInt(page, 1, 1, 10000);
    if (!parsedPage.ok) {
      return res.status(400).json({ success: false, error: `page: ${parsedPage.error}` });
    }

    const pageSize = parsedLimit.value;
    const pageNum = parsedPage.value;
    const skip = (pageNum - 1) * pageSize;

    const [entities, total] = await Promise.all([
      KnowledgeEntity.find(filter).sort({ canonicalName: 1 }).skip(skip).limit(pageSize).lean(),
      KnowledgeEntity.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: entities,
      pagination: { total, page: pageNum, limit: pageSize },
    });
  } catch (err: any) {
    console.error("listEntities error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to list knowledge entities" });
  }
};

// GET /api/knowledge-graph/entities/:id/neighbors
export const getEntityNeighbors = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid entity ID" });
  }

  const parsedHops = parseStrictBoundedInt(req.query.maxHops, 2, 1, 3);
  if (!parsedHops.ok) {
    return res.status(400).json({ success: false, error: `maxHops: ${parsedHops.error}` });
  }

  let direction: "in" | "out" | "both" = "both";
  if (req.query.direction !== undefined) {
    if (typeof req.query.direction !== "string" || !VALID_DIRECTIONS.has(req.query.direction)) {
      return res.status(400).json({ success: false, error: "direction must be 'in', 'out', or 'both'" });
    }
    direction = req.query.direction as "in" | "out" | "both";
  }

  try {
    const result = await traverseGraph(userId, id, {
      maxHops: parsedHops.value,
      direction,
    });

    return res.status(200).json({ success: true, data: result });
  } catch (err: any) {
    console.error("getEntityNeighbors error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to traverse entity neighbors" });
  }
};

// GET /api/knowledge-graph/search
export const searchGraph = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  if (typeof req.query.query !== "string" || !req.query.query.trim()) {
    return res.status(400).json({ success: false, error: "query is required" });
  }
  const query = req.query.query.trim();
  if (query.length > MAX_GRAPH_QUERY_LENGTH) {
    return res.status(400).json({
      success: false,
      error: `query must be at most ${MAX_GRAPH_QUERY_LENGTH} characters`,
    });
  }

  if (req.query.target !== undefined && (typeof req.query.target !== "string" || req.query.target.trim().length > MAX_GRAPH_QUERY_LENGTH)) {
    return res.status(400).json({ success: false, error: "Invalid target parameter" });
  }

  const parsedHops = parseStrictBoundedInt(req.query.maxHops, 2, 1, 3);
  if (!parsedHops.ok) {
    return res.status(400).json({ success: false, error: `maxHops: ${parsedHops.error}` });
  }

  try {
    const target = typeof req.query.target === "string" && req.query.target.trim() ? req.query.target.trim() : undefined;

    const result = await searchKnowledgeGraph({
      userId,
      query,
      target,
      maxHops: parsedHops.value,
    });

    return res.status(200).json({ success: true, data: result });
  } catch (err: any) {
    console.error("searchGraph error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to search knowledge graph" });
  }
};
