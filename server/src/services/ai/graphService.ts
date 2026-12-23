import Item from "../../models/item.model.js";
import Collection from "../../models/collection.model.js";
import KnowledgeEntity from "../../models/knowledgeEntity.model.js";
import KnowledgeRelation from "../../models/knowledgeRelation.model.js";

export interface GraphNode {
  id: string;
  label: string;
  type: "document" | "collection" | "tag" | "entity";
  color?: string;
  val: number; // size weight
  entityType?: string;
}

export interface GraphLink {
  source: string;
  target: string;
  label?: string;
}

export interface KnowledgeGraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

/**
 * Builds interactive knowledge graph nodes and links for a user, combining
 * collection folders, documents, tags, and extracted knowledge entities and relations.
 */
export async function getKnowledgeGraph(userId: string): Promise<KnowledgeGraphData> {
  const [items, collections, entities, relations] = await Promise.all([
    Item.find({ userId }).lean(),
    Collection.find({ userId }).lean(),
    KnowledgeEntity.find({ userId, status: "active" }).limit(50).lean(),
    KnowledgeRelation.find({ userId, status: "active" })
      .populate("subjectEntityId", "canonicalName")
      .populate("objectEntityId", "canonicalName")
      .limit(60)
      .lean(),
  ]);

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const tagNodeSet = new Set<string>();

  // 1. Add Collection Nodes
  collections.forEach((col: any) => {
    nodes.push({
      id: `col_${col._id}`,
      label: col.name,
      type: "collection",
      color: col.color || "#8B5CF6",
      val: 20,
    });
  });

  // 2. Add Document Nodes & Collection Links
  items.forEach((item: any) => {
    const docId = `doc_${item._id}`;
    nodes.push({
      id: docId,
      label: item.title,
      type: "document",
      color: item.type === "pdf" ? "#A78BFA" : item.type === "github" ? "#34D399" : "#38BDF8",
      val: 12,
    });

    if (item.collectionId) {
      links.push({
        source: `col_${item.collectionId}`,
        target: docId,
        label: "contains",
      });
    }

    // Process Tags
    if (Array.isArray(item.tags)) {
      item.tags.forEach((tag: string) => {
        const tagId = `tag_${tag.toLowerCase()}`;
        if (!tagNodeSet.has(tagId)) {
          tagNodeSet.add(tagId);
          nodes.push({
            id: tagId,
            label: `#${tag}`,
            type: "tag",
            color: "#F59E0B",
            val: 8,
          });
        }
        links.push({
          source: docId,
          target: tagId,
          label: "tagged",
        });
      });
    }
  });

  // 3. Add Extracted Knowledge Entities
  const entityNodeSet = new Set<string>();
  entities.forEach((entity: any) => {
    const entId = `ent_${entity._id}`;
    entityNodeSet.add(entity._id.toString());
    nodes.push({
      id: entId,
      label: entity.canonicalName,
      type: "entity",
      color: "#10B981", // Emerald green for extracted knowledge entities
      val: 14,
      entityType: entity.entityType,
    });
  });

  // 4. Add Extracted Knowledge Relationships
  relations.forEach((rel: any) => {
    const subObj = rel.subjectEntityId as any;
    const objObj = rel.objectEntityId as any;
    if (subObj && objObj && entityNodeSet.has(subObj._id.toString()) && entityNodeSet.has(objObj._id.toString())) {
      links.push({
        source: `ent_${subObj._id}`,
        target: `ent_${objObj._id}`,
        label: rel.predicate,
      });
    }
  });

  return { nodes, links };
}
