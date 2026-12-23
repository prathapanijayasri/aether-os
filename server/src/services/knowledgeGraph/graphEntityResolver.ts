import KnowledgeEntity, { KnowledgeEntityType } from "../../models/knowledgeEntity.model.js";
import { EntityResolutionMatch } from "./graphTypes.js";

/**
 * Normalizes an entity name into a canonical lowercase key for comparison.
 */
export function normalizeEntityName(rawName: string): string {
  if (!rawName) return "";
  return rawName
    .toLowerCase()
    .trim()
    .replace(/^(?:the\s+|apache\s+)+/gi, "") // Standardize common organization/article prefixes for matching
    .replace(/[^a-z0-9]/g, ""); // Strip non-alphanumeric punctuation
}

/**
 * Explicit disjoint pairs that MUST NEVER be merged despite lexical similarity or prefixes.
 */
const FORBIDDEN_MERGE_PAIRS: Array<[RegExp, RegExp]> = [
  [/^java$/i, /^javascript$/i],
  [/^java$/i, /^js$/i],
  [/^c$/i, /^c\+\+$/i],
  [/^c$/i, /^c#$/i],
  [/^c\+\+$/i, /^c#$/i],
  [/^react$/i, /^react\s*native$/i],
  [/^typescript$/i, /^javascript$/i],
  [/^python$/i, /^cpython$/i],
  [/^kafka$/i, /^rabbitmq$/i],
  [/^sql$/i, /^nosql$/i],
];

/**
 * Checks if merging candidateA and candidateB is strictly prohibited.
 */
export function isForbiddenMerge(nameA: string, nameB: string): boolean {
  const cleanA = nameA.trim().toLowerCase();
  const cleanB = nameB.trim().toLowerCase();
  if (cleanA === cleanB) return false;

  for (const [patternA, patternB] of FORBIDDEN_MERGE_PAIRS) {
    if (
      (patternA.test(cleanA) && patternB.test(cleanB)) ||
      (patternB.test(cleanA) && patternA.test(cleanB))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates whether two entity types are semantically compatible for merging.
 */
export function areTypesCompatible(typeA: KnowledgeEntityType, typeB: KnowledgeEntityType): boolean {
  if (typeA === typeB) return true;
  if (typeA === "other" || typeB === "other" || typeA === "concept" || typeB === "concept") return true;

  // Compatible technical categories
  const techCategories = new Set([
    "technology",
    "framework",
    "library",
    "database",
    "service",
    "programming_language",
  ]);
  if (techCategories.has(typeA) && techCategories.has(typeB)) {
    return true;
  }

  // Incompatible (e.g. Person vs Database, Organization vs Programming Language)
  return false;
}

/**
 * Conservatively resolves an extracted entity against existing entities for the tenant.
 * Prioritizes high precision over high recall.
 */
export async function resolveEntity(
  userId: string,
  candidate: {
    name: string;
    entityType?: KnowledgeEntityType;
    aliases?: string[];
  }
): Promise<EntityResolutionMatch> {
  const rawName = candidate.name.trim();
  if (!rawName) {
    return { resolved: false, confidence: 0, isNew: true };
  }

  const normCandidate = normalizeEntityName(rawName);
  const candidateType = candidate.entityType || "concept";

  // 1. Exact normalized name match
  const exactNormalized = await KnowledgeEntity.findOne({
    userId,
    status: "active",
    $or: [
      { normalizedName: normCandidate },
      { canonicalName: { $regex: new RegExp(`^${rawName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
    ],
  });

  if (exactNormalized) {
    if (!isForbiddenMerge(rawName, exactNormalized.canonicalName)) {
      if (areTypesCompatible(candidateType, exactNormalized.entityType)) {
        return {
          resolved: true,
          entityId: exactNormalized._id.toString(),
          canonicalName: exactNormalized.canonicalName,
          confidence: 0.98,
          isNew: false,
        };
      }
    }
  }

  // 2. Exact alias match
  const aliasMatch = await KnowledgeEntity.findOne({
    userId,
    status: "active",
    aliases: { $elemMatch: { $regex: new RegExp(`^${rawName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
  });

  if (aliasMatch) {
    if (!isForbiddenMerge(rawName, aliasMatch.canonicalName)) {
      if (areTypesCompatible(candidateType, aliasMatch.entityType)) {
        return {
          resolved: true,
          entityId: aliasMatch._id.toString(),
          canonicalName: aliasMatch.canonicalName,
          confidence: 0.95,
          isNew: false,
        };
      }
    }
  }

  // 3. Known standard alias expansions (e.g., "Kafka" <-> "Apache Kafka", "React" <-> "React.js")
  const strippedPrefix = rawName.replace(/^apache\s+/i, "").replace(/\.js$/i, "").trim();
  if (strippedPrefix.length > 2 && strippedPrefix !== rawName) {
    const strippedNorm = normalizeEntityName(strippedPrefix);
    const prefixMatch = await KnowledgeEntity.findOne({
      userId,
      status: "active",
      $or: [
        { normalizedName: strippedNorm },
        { aliases: { $elemMatch: { $regex: new RegExp(`^${strippedPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } } },
      ],
    });

    if (prefixMatch && !isForbiddenMerge(rawName, prefixMatch.canonicalName)) {
      if (areTypesCompatible(candidateType, prefixMatch.entityType)) {
        return {
          resolved: true,
          entityId: prefixMatch._id.toString(),
          canonicalName: prefixMatch.canonicalName,
          confidence: 0.90,
          isNew: false,
        };
      }
    }
  }

  // 4. Candidate has aliases that match existing entity canonical names
  if (candidate.aliases && candidate.aliases.length > 0) {
    for (const alias of candidate.aliases) {
      if (alias.trim().length > 2) {
        const matchingExisting = await KnowledgeEntity.findOne({
          userId,
          status: "active",
          $or: [
            { canonicalName: { $regex: new RegExp(`^${alias.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
            { normalizedName: normalizeEntityName(alias) },
          ],
        });

        if (matchingExisting && !isForbiddenMerge(rawName, matchingExisting.canonicalName)) {
          if (areTypesCompatible(candidateType, matchingExisting.entityType)) {
            return {
              resolved: true,
              entityId: matchingExisting._id.toString(),
              canonicalName: matchingExisting.canonicalName,
              confidence: 0.88,
              isNew: false,
            };
          }
        }
      }
    }
  }

  // If confidence is low or no safe match found, keep separate (Conservative principle)
  return {
    resolved: false,
    confidence: 1.0, // High confidence that it should be a fresh separate entity
    isNew: true,
  };
}
