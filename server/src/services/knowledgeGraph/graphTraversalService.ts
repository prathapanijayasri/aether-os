import mongoose from "mongoose";
import KnowledgeEntity from "../../models/knowledgeEntity.model.js";
import KnowledgeRelation from "../../models/knowledgeRelation.model.js";
import {
  GraphTraversalOptions,
  GraphTraversalResult,
  TraversedNode,
  TraversedEdge,
  TraversedPath,
} from "./graphTypes.js";

const DEFAULT_MAX_HOPS = 2;
const HARD_MAX_HOPS = 3;
const DEFAULT_MAX_NODES = 20;
const DEFAULT_MAX_RELATIONS = 30;

/**
 * Bounded deterministic traversal across the user's Knowledge Graph starting from a root entity.
 * Guarantees cycle termination via visited sets and strict budget caps.
 */
export async function traverseGraph(
  userId: string,
  startEntityId: string,
  options: GraphTraversalOptions = {}
): Promise<GraphTraversalResult> {
  if (!userId || !startEntityId) {
    return {
      nodes: [],
      edges: [],
      paths: [],
      totalNodes: 0,
      totalEdges: 0,
      maxHopReached: 0,
    };
  }

  const maxHops = Math.min(Math.max(1, options.maxHops ?? DEFAULT_MAX_HOPS), HARD_MAX_HOPS);
  const maxNodes = Math.min(options.maxNodes ?? DEFAULT_MAX_NODES, 50);
  const maxRelations = Math.min(options.maxRelations ?? DEFAULT_MAX_RELATIONS, 60);
  const direction = options.direction || "both"; // 'out', 'in', or 'both'

  const rootEntity = await KnowledgeEntity.findOne({
    _id: new mongoose.Types.ObjectId(startEntityId),
    userId,
    status: "active",
  }).lean();

  if (!rootEntity) {
    return {
      nodes: [],
      edges: [],
      paths: [],
      totalNodes: 0,
      totalEdges: 0,
      maxHopReached: 0,
    };
  }

  const nodesMap = new Map<string, TraversedNode>();
  const edgesMap = new Map<string, TraversedEdge>();
  const paths: TraversedPath[] = [];

  // Add root node at hop 0
  nodesMap.set(rootEntity._id.toString(), {
    entityId: rootEntity._id.toString(),
    canonicalName: rootEntity.canonicalName,
    entityType: rootEntity.entityType,
    description: rootEntity.description,
    hopDistance: 0,
  });

  const visitedEntities = new Set<string>([rootEntity._id.toString()]);
  const visitedRelations = new Set<string>();

  // Queue item: { entityId, hop, nodePathIds, nodePathNames, predicatePath }
  interface QueueItem {
    entityId: string;
    entityName: string;
    hop: number;
    nodePathIds: string[];
    nodePathNames: string[];
    predicatePath: string[];
  }

  const queue: QueueItem[] = [
    {
      entityId: rootEntity._id.toString(),
      entityName: rootEntity.canonicalName,
      hop: 0,
      nodePathIds: [rootEntity._id.toString()],
      nodePathNames: [rootEntity.canonicalName],
      predicatePath: [],
    },
  ];

  let maxHopReached = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.hop >= maxHops) continue;

    if (nodesMap.size >= maxNodes || edgesMap.size >= maxRelations) {
      break;
    }

    const currentObjId = new mongoose.Types.ObjectId(current.entityId);

    // Build direction query
    const relationQueries: any[] = [];
    if (direction === "out" || direction === "both") {
      relationQueries.push({ subjectEntityId: currentObjId });
    }
    if (direction === "in" || direction === "both") {
      relationQueries.push({ objectEntityId: currentObjId });
    }

    const relations = await KnowledgeRelation.find({
      userId,
      status: "active",
      $or: relationQueries,
    })
      .populate("subjectEntityId", "canonicalName entityType description")
      .populate("objectEntityId", "canonicalName entityType description")
      .limit(maxRelations)
      .lean();

    for (const rel of relations) {
      if (edgesMap.size >= maxRelations) break;

      const relId = rel._id.toString();
      if (visitedRelations.has(relId)) continue;
      visitedRelations.add(relId);

      const subObj = rel.subjectEntityId as any;
      const objObj = rel.objectEntityId as any;
      if (!subObj || !objObj) continue;

      const subId = subObj._id.toString();
      const objId = objObj._id.toString();
      const subName = subObj.canonicalName || "Unknown";
      const objName = objObj.canonicalName || "Unknown";

      // Store edge
      const edge: TraversedEdge = {
        relationId: relId,
        subjectId: subId,
        subjectName: subName,
        predicate: rel.predicate,
        objectId: objId,
        objectName: objName,
        confidence: rel.confidence,
        sourceRefs: (rel.sourceRefs || []).map((s: any) => ({
          itemId: s.itemId?.toString(),
          chunkId: s.chunkId?.toString(),
          textSnippet: s.textSnippet,
        })),
      };
      edgesMap.set(relId, edge);

      // Determine neighbor
      const isOutgoing = subId === current.entityId;
      const neighborId = isOutgoing ? objId : subId;
      const neighborObj = isOutgoing ? objObj : subObj;
      const neighborName = isOutgoing ? objName : subName;
      const nextHop = current.hop + 1;

      // Add neighbor node if within bounds
      if (!nodesMap.has(neighborId)) {
        if (nodesMap.size < maxNodes) {
          nodesMap.set(neighborId, {
            entityId: neighborId,
            canonicalName: neighborName,
            entityType: neighborObj.entityType || "concept",
            description: neighborObj.description,
            hopDistance: nextHop,
          });
        }
      }

      if (nextHop > maxHopReached) {
        maxHopReached = nextHop;
      }

      // Record path
      const nextNodeIds = [...current.nodePathIds, neighborId];
      const nextNodeNames = [...current.nodePathNames, neighborName];
      const nextPreds = [...current.predicatePath, isOutgoing ? rel.predicate : `inversely_${rel.predicate}`];

      const pathDesc = nextNodeNames.reduce((acc, name, idx) => {
        if (idx === 0) return name;
        return `${acc} --[${nextPreds[idx - 1]}]--> ${name}`;
      }, "");

      paths.push({
        nodeIds: nextNodeIds,
        nodeNames: nextNodeNames,
        predicates: nextPreds,
        description: pathDesc,
      });

      // Target early stopping if requested
      if (options.targetEntityId && neighborId === options.targetEntityId) {
        return {
          nodes: Array.from(nodesMap.values()),
          edges: Array.from(edgesMap.values()),
          paths,
          totalNodes: nodesMap.size,
          totalEdges: edgesMap.size,
          maxHopReached,
        };
      }

      // Enqueue neighbor if not visited
      if (!visitedEntities.has(neighborId) && nextHop < maxHops) {
        visitedEntities.add(neighborId);
        queue.push({
          entityId: neighborId,
          entityName: neighborName,
          hop: nextHop,
          nodePathIds: nextNodeIds,
          nodePathNames: nextNodeNames,
          predicatePath: nextPreds,
        });
      }
    }
  }

  return {
    nodes: Array.from(nodesMap.values()),
    edges: Array.from(edgesMap.values()),
    paths,
    totalNodes: nodesMap.size,
    totalEdges: edgesMap.size,
    maxHopReached,
  };
}

/**
 * Searches for a connecting relationship path between two entities up to maxHops.
 */
export async function findPathBetweenEntities(
  userId: string,
  startEntityId: string,
  targetEntityId: string,
  maxHops: number = 2
): Promise<TraversedPath | null> {
  const result = await traverseGraph(userId, startEntityId, {
    maxHops,
    targetEntityId,
    direction: "both",
  });

  const match = result.paths.find(
    (p) => p.nodeIds[0] === startEntityId && p.nodeIds[p.nodeIds.length - 1] === targetEntityId
  );

  return match || null;
}
