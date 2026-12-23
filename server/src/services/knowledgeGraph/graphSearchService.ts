import mongoose from "mongoose";
import KnowledgeEntity from "../../models/knowledgeEntity.model.js";
import Chunk from "../../models/Chunk.js";
import Item from "../../models/item.model.js";
import { SearchKnowledgeGraphParams, GraphSearchResult } from "./graphTypes.js";
import { normalizeEntityName } from "./graphEntityResolver.js";
import { traverseGraph, findPathBetweenEntities } from "./graphTraversalService.js";

/**
 * Searches the user's Knowledge Graph, traverses relationships, and resolves supporting
 * document text and item titles for verifiable provenance.
 */
export async function searchKnowledgeGraph(
  params: SearchKnowledgeGraphParams
): Promise<GraphSearchResult> {
  const { userId, query, target, maxHops = 2, limit = 10 } = params;

  if (!userId || !query?.trim()) {
    return {
      entities: [],
      relations: [],
      paths: [],
      humanSummary: "No query specified for knowledge graph search.",
      supportingChunks: [],
    };
  }

  const cleanQuery = query.trim();
  const normQuery = normalizeEntityName(cleanQuery);

  // 1. Locate starting entity
  let startEntities = await KnowledgeEntity.find({
    userId,
    status: "active",
    $or: [
      { normalizedName: normQuery },
      { canonicalName: { $regex: new RegExp(cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") } },
      { aliases: { $elemMatch: { $regex: new RegExp(cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") } } },
    ],
  })
    .limit(3)
    .lean();

  // If no direct substring/regex match, search for user entities mentioned inside cleanQuery
  if (startEntities.length === 0) {
    const allUserEntities = await KnowledgeEntity.find({ userId, status: "active" })
      .select("_id canonicalName normalizedName aliases entityType description")
      .limit(100)
      .lean();

    const lowerQuery = cleanQuery.toLowerCase();
    const matches = allUserEntities.filter((e) => {
      const canonLower = e.canonicalName.toLowerCase();
      if (lowerQuery.includes(canonLower) && canonLower.length >= 3) return true;
      if (e.aliases && e.aliases.some((a: string) => lowerQuery.includes(a.toLowerCase()) && a.length >= 3)) return true;
      if (e.normalizedName.length >= 4 && normQuery.includes(e.normalizedName)) return true;
      return false;
    });

    // Sort by longest matching name first (e.g. "Project Aurora" over "Aurora")
    matches.sort((a, b) => b.canonicalName.length - a.canonicalName.length);
    if (matches.length > 0) {
      startEntities = matches.slice(0, 3);
    }
  }

  if (startEntities.length === 0) {
    return {
      entities: [],
      relations: [],
      paths: [],
      humanSummary: `No knowledge graph entities found matching "${cleanQuery}".`,
      supportingChunks: [],
    };
  }

  const rootEntity = startEntities[0];
  let traversalResult;

  // 2. If target entity is specified, seek connecting path
  if (target && target.trim()) {
    const cleanTarget = target.trim();
    const normTarget = normalizeEntityName(cleanTarget);

    let targetEntities = await KnowledgeEntity.find({
      userId,
      status: "active",
      $or: [
        { normalizedName: normTarget },
        { canonicalName: { $regex: new RegExp(cleanTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") } },
        { aliases: { $elemMatch: { $regex: new RegExp(cleanTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") } } },
      ],
    })
      .limit(1)
      .lean();

    if (targetEntities.length === 0) {
      const allUserEntities = await KnowledgeEntity.find({ userId, status: "active" })
        .select("_id canonicalName normalizedName aliases entityType description")
        .limit(100)
        .lean();

      const lowerTarget = cleanTarget.toLowerCase();
      const targetMatches = allUserEntities.filter((e) => {
        const canonLower = e.canonicalName.toLowerCase();
        if (lowerTarget.includes(canonLower) && canonLower.length >= 3) return true;
        if (e.aliases && e.aliases.some((a: string) => lowerTarget.includes(a.toLowerCase()) && a.length >= 3)) return true;
        return false;
      });
      if (targetMatches.length > 0) {
        targetEntities = targetMatches.slice(0, 1);
      }
    }

    if (targetEntities.length > 0) {
      const targetEntity = targetEntities[0];
      const connectingPath = await findPathBetweenEntities(
        userId,
        rootEntity._id.toString(),
        targetEntity._id.toString(),
        maxHops
      );

      if (connectingPath) {
        traversalResult = await traverseGraph(userId, rootEntity._id.toString(), {
          maxHops,
          targetEntityId: targetEntity._id.toString(),
        });
      }
    }
  }

  // Fallback to standard neighborhood traversal if path wasn't found or target was omitted
  if (!traversalResult) {
    traversalResult = await traverseGraph(userId, rootEntity._id.toString(), {
      maxHops,
      maxNodes: limit * 2,
      maxRelations: limit * 3,
    });
  }

  // 3. Resolve supporting chunks for provenance
  const chunkIdsToFetch = new Set<string>();
  const itemIdsToFetch = new Set<string>();

  for (const edge of traversalResult.edges) {
    for (const ref of edge.sourceRefs) {
      if (ref.chunkId && mongoose.Types.ObjectId.isValid(ref.chunkId)) {
        chunkIdsToFetch.add(ref.chunkId);
      }
      if (ref.itemId && mongoose.Types.ObjectId.isValid(ref.itemId)) {
        itemIdsToFetch.add(ref.itemId);
      }
    }
  }

  // Fetch titles
  const titleMap = new Map<string, string>();
  if (itemIdsToFetch.size > 0) {
    const items = await Item.find({
      _id: { $in: Array.from(itemIdsToFetch).map((id) => new mongoose.Types.ObjectId(id)) },
      userId,
    })
      .select("_id title")
      .lean();
    for (const it of items) {
      titleMap.set((it as any)._id.toString(), (it as any).title);
    }
  }

  // Fetch chunk texts
  const supportingChunks: Array<{
    chunkId?: string;
    itemId?: string;
    title?: string;
    text: string;
  }> = [];

  if (chunkIdsToFetch.size > 0) {
    const chunks = await Chunk.find({
      _id: { $in: Array.from(chunkIdsToFetch).map((id) => new mongoose.Types.ObjectId(id)) },
      userId,
    }).lean();

    for (const ch of chunks) {
      const itId = (ch as any).itemId?.toString();
      supportingChunks.push({
        chunkId: (ch as any)._id.toString(),
        itemId: itId,
        title: itId ? titleMap.get(itId) : undefined,
        text: (ch as any).text,
      });
    }
  }

  // 4. Build readable summary of relationships
  const relationSummaries: string[] = [];
  for (const edge of traversalResult.edges) {
    const docSource = edge.sourceRefs[0]?.itemId
      ? titleMap.get(edge.sourceRefs[0].itemId)
      : undefined;
    const attribution = docSource ? ` (source: "${docSource}")` : "";
    relationSummaries.push(
      `• ${edge.subjectName} --[${edge.predicate}]--> ${edge.objectName}${attribution}`
    );
  }

  const pathSummaries = traversalResult.paths.map((p) => p.description);

  const humanSummary =
    relationSummaries.length > 0
      ? `Knowledge Graph relationships for "${rootEntity.canonicalName}":\n` +
        relationSummaries.join("\n")
      : `Found entity "${rootEntity.canonicalName}" (${rootEntity.entityType}), but no active relationships were mapped.`;

  return {
    entities: traversalResult.nodes.map((n) => ({
      id: n.entityId,
      canonicalName: n.canonicalName,
      entityType: n.entityType,
      aliases: [],
      description: n.description,
    })),
    relations: traversalResult.edges.map((e) => ({
      id: e.relationId,
      subject: e.subjectName,
      predicate: e.predicate,
      object: e.objectName,
      confidence: e.confidence,
      sourceRefs: e.sourceRefs,
    })),
    paths: pathSummaries,
    humanSummary,
    supportingChunks,
  };
}
