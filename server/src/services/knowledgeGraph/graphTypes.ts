import { KnowledgeEntityType } from "../../models/knowledgeEntity.model.js";

export interface ExtractedEntity {
  name: string;
  entityType: KnowledgeEntityType;
  aliases?: string[];
  description?: string;
  confidence?: number;
}

export interface ExtractedRelation {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  evidenceSnippet?: string;
}

export interface GraphExtractionResult {
  entities: ExtractedEntity[];
  relations: ExtractedRelation[];
}

export interface EntityResolutionMatch {
  resolved: boolean;
  entityId?: string;
  canonicalName?: string;
  confidence: number;
  isNew: boolean;
}

export interface GraphTraversalOptions {
  maxHops?: number;
  maxNodes?: number;
  maxRelations?: number;
  predicateFilter?: string[];
  entityTypeFilter?: string[];
  targetEntityId?: string;
  direction?: "out" | "in" | "both";
}

export interface TraversedNode {
  entityId: string;
  canonicalName: string;
  entityType: string;
  description?: string;
  hopDistance: number;
}

export interface TraversedEdge {
  relationId: string;
  subjectId: string;
  subjectName: string;
  predicate: string;
  objectId: string;
  objectName: string;
  confidence: number;
  sourceRefs: Array<{
    itemId?: string;
    chunkId?: string;
    textSnippet?: string;
  }>;
}

export interface TraversedPath {
  nodeIds: string[];
  nodeNames: string[];
  predicates: string[];
  description: string;
}

export interface GraphTraversalResult {
  nodes: TraversedNode[];
  edges: TraversedEdge[];
  paths: TraversedPath[];
  totalNodes: number;
  totalEdges: number;
  maxHopReached: number;
}

export interface SearchKnowledgeGraphParams {
  userId: string;
  query: string;
  target?: string;
  maxHops?: number;
  relationTypes?: string[];
  limit?: number;
}

export interface GraphSearchResult {
  entities: Array<{
    id: string;
    canonicalName: string;
    entityType: string;
    aliases: string[];
    description?: string;
  }>;
  relations: Array<{
    id: string;
    subject: string;
    predicate: string;
    object: string;
    confidence: number;
    sourceRefs: Array<{
      itemId?: string;
      chunkId?: string;
      textSnippet?: string;
    }>;
  }>;
  paths: string[];
  humanSummary: string;
  supportingChunks: Array<{
    chunkId?: string;
    itemId?: string;
    title?: string;
    text: string;
  }>;
}
