import mongoose from "mongoose";
import KnowledgeEntity, { IEntitySourceRef } from "../../models/knowledgeEntity.model.js";
import KnowledgeRelation, { IRelationSourceRef } from "../../models/knowledgeRelation.model.js";
import { GraphExtractionResult } from "./graphTypes.js";
import { resolveEntity, normalizeEntityName } from "./graphEntityResolver.js";

export interface PersistGraphParams {
  userId: string;
  itemId?: string;
  chunkId?: string;
  extraction: GraphExtractionResult;
  textSnippet?: string;
}

/**
 * Persists an extraction result into the user's Knowledge Graph, performing
 * conservative entity resolution, relationship deduplication, and source reference preservation.
 */
export async function persistGraphData(params: PersistGraphParams): Promise<{
  persistedEntities: number;
  persistedRelations: number;
}> {
  const { userId, itemId, chunkId, extraction, textSnippet } = params;
  if (!userId) {
    throw new Error("[GraphPersistence] userId is strictly required for tenant isolation.");
  }

  const entityNameToId = new Map<string, mongoose.Types.ObjectId>();
  let persistedEntities = 0;
  let persistedRelations = 0;

  // 1. Persist and resolve entities
  for (const extracted of extraction.entities) {
    const rawName = extracted.name.trim();
    if (!rawName) continue;

    try {
      const match = await resolveEntity(userId, {
        name: rawName,
        entityType: extracted.entityType,
        aliases: extracted.aliases,
      });

      const sourceRef: IEntitySourceRef = {
        itemId: itemId ? new mongoose.Types.ObjectId(itemId) : undefined,
        chunkId: chunkId ? new mongoose.Types.ObjectId(chunkId) : undefined,
        textSnippet: textSnippet?.slice(0, 300),
        extractedAt: new Date(),
      };

      let entityId: mongoose.Types.ObjectId;

      if (match.resolved && match.entityId) {
        entityId = new mongoose.Types.ObjectId(match.entityId);
        const existing = await KnowledgeEntity.findOne({ _id: entityId, userId });
        if (existing) {
          // Append new aliases without duplicates
          const currentAliases = new Set(existing.aliases || []);
          for (const alias of extracted.aliases || []) {
            if (alias && alias.toLowerCase() !== existing.canonicalName.toLowerCase()) {
              currentAliases.add(alias);
            }
          }
          existing.aliases = Array.from(currentAliases);

          // Append sourceRef only if this (itemId, chunkId) provenance pair is not already present
          const hasSameSource = existing.sourceRefs?.some(
            (s: any) =>
              (s.itemId?.toString() || "") === (itemId || "") &&
              (s.chunkId?.toString() || "") === (chunkId || "")
          );
          if (!hasSameSource) {
            existing.sourceRefs.push(sourceRef);
          }

          if (!existing.description && extracted.description) {
            existing.description = extracted.description;
          }

          await existing.save();
        }
      } else {
        // Create new entity
        const norm = normalizeEntityName(rawName);
        const created = await KnowledgeEntity.create({
          userId,
          canonicalName: rawName,
          normalizedName: norm,
          entityType: extracted.entityType || "concept",
          aliases: extracted.aliases || [],
          description: extracted.description,
          confidence: extracted.confidence ?? 0.9,
          status: "active",
          sourceRefs: [sourceRef],
        });
        entityId = created._id;
        persistedEntities++;
      }

      entityNameToId.set(rawName.toLowerCase(), entityId);
      // Map aliases to the same entity ID in the local map
      for (const alias of extracted.aliases || []) {
        entityNameToId.set(alias.toLowerCase(), entityId);
      }
    } catch (err: any) {
      console.warn(`[GraphPersistence] Failed to persist entity "${rawName}":`, err.message);
    }
  }

  // 2. Persist and resolve relationships
  for (const rel of extraction.relations) {
    const subKey = rel.subject.trim().toLowerCase();
    const objKey = rel.object.trim().toLowerCase();

    let subId = entityNameToId.get(subKey);
    let objId = entityNameToId.get(objKey);

    // If subject was not in local map, try resolving from database
    if (!subId) {
      const matchSub = await resolveEntity(userId, { name: rel.subject });
      if (matchSub.resolved && matchSub.entityId) {
        subId = new mongoose.Types.ObjectId(matchSub.entityId);
      }
    }

    // If object was not in local map, try resolving from database
    if (!objId) {
      const matchObj = await resolveEntity(userId, { name: rel.object });
      if (matchObj.resolved && matchObj.entityId) {
        objId = new mongoose.Types.ObjectId(matchObj.entityId);
      }
    }

    // Only create relationships when both endpoints exist and are distinct
    if (!subId || !objId || subId.equals(objId)) {
      continue;
    }

    const predicate = rel.predicate.trim().toLowerCase().replace(/\s+/g, "_");
    const relationSourceRef: IRelationSourceRef = {
      itemId: itemId ? new mongoose.Types.ObjectId(itemId) : undefined,
      chunkId: chunkId ? new mongoose.Types.ObjectId(chunkId) : undefined,
      textSnippet: (rel.evidenceSnippet || textSnippet || "").slice(0, 300),
      extractedAt: new Date(),
    };

    try {
      const existingRel = await KnowledgeRelation.findOne({
        userId,
        subjectEntityId: subId,
        predicate,
        objectEntityId: objId,
      });

      if (existingRel) {
        const hasSameSource = existingRel.sourceRefs?.some(
          (s: any) =>
            (s.itemId?.toString() || "") === (itemId || "") &&
            (s.chunkId?.toString() || "") === (chunkId || "")
        );
        if (!hasSameSource) {
          existingRel.sourceRefs.push(relationSourceRef);
          await existingRel.save();
        }
      } else {
        await KnowledgeRelation.create({
          userId,
          subjectEntityId: subId,
          predicate,
          objectEntityId: objId,
          confidence: rel.confidence ?? 0.9,
          status: "active",
          sourceRefs: [relationSourceRef],
        });
        persistedRelations++;
      }
    } catch (err: any) {
      console.warn(
        `[GraphPersistence] Failed to persist relation "${rel.subject} -[${predicate}]-> ${rel.object}":`,
        err.message
      );
    }
  }

  return { persistedEntities, persistedRelations };
}

/**
 * Cascades cleanup of graph entities and relations when a parent knowledge item is deleted.
 */
export async function cleanupGraphForItem(userId: string, itemId: string): Promise<void> {
  if (!userId || !itemId) return;

  try {
    const itemObjId = new mongoose.Types.ObjectId(itemId);

    // 1. Pull sourceRefs referencing this itemId from relations
    await KnowledgeRelation.updateMany(
      { userId, "sourceRefs.itemId": itemObjId },
      { $pull: { sourceRefs: { itemId: itemObjId } } as any }
    );

    // 2. Delete relations that have no remaining sourceRefs
    await KnowledgeRelation.deleteMany({
      userId,
      $or: [{ sourceRefs: { $size: 0 } }, { sourceRefs: { $exists: false } }],
    });

    // 3. Pull sourceRefs referencing this itemId from entities
    await KnowledgeEntity.updateMany(
      { userId, "sourceRefs.itemId": itemObjId },
      { $pull: { sourceRefs: { itemId: itemObjId } } as any }
    );

    // 4. Delete entities that have no remaining sourceRefs
    await KnowledgeEntity.deleteMany({
      userId,
      $or: [{ sourceRefs: { $size: 0 } }, { sourceRefs: { $exists: false } }],
    });

    console.log(`[GraphPersistence] Cleaned up graph assets for item: ${itemId} (user: ${userId})`);
  } catch (err: any) {
    console.warn(`[GraphPersistence] Error during graph cleanup for item ${itemId}:`, err.message);
  }
}
