/**
 * Phase 12: Long-Term Memory, Personalization & Episodic Learning
 *
 * Memory Persistence Service:
 * Manages the lifecycle, deduplication, conflict detection, temporal supersession,
 * and scope-enforced persistence of durable memories in MongoDB.
 *
 * Rules:
 * 1. Idempotent persistence: Repeated extractions of the same fact do not spawn duplicate records.
 * 2. Strict supersession: Conflicting preferences or project specs link the older memory
 *    (status: SUPERSEDED) to the new memory (status: ACTIVE) preserving full audit provenance.
 * 3. Scope & Tenant Isolation: Every memory enforces tenantId, userId, and scope boundaries.
 * 4. Deleted memories are marked DELETED and immediately excluded from active operations.
 */

import mongoose from "mongoose";
import Memory, {
  IMemory,
  MemoryType,
  MemoryScope,
  normalizeMemoryContent,
} from "../../models/memory.model.js";
import type { ExtractedMemoryDraft } from "./memoryExtractionService.js";

export type PersistMemoryInput = Partial<ExtractedMemoryDraft> & {
  content: string;
};

export interface PersistMemoryResult {
  memory: IMemory;
  action: "created" | "deduplicated" | "superseded";
  supersededMemoryId?: string;
}

// Known entity categories for conflict detection
const TECH_LANGUAGES = [
  "java",
  "python",
  "javascript",
  "typescript",
  "rust",
  "go",
  "golang",
  "c++",
  "c#",
  "kotlin",
  "ruby",
  "swift",
  "php",
];

const DATABASES = [
  "mongodb",
  "postgresql",
  "postgres",
  "mysql",
  "redis",
  "cassandra",
  "dynamodb",
  "sqlite",
  "oracle",
  "elasticsearch",
];

const UI_FRAMEWORKS = ["react", "angular", "vue", "svelte", "nextjs", "nuxt"];

/**
 * Detects if a new memory contradicts and supersedes an existing active memory.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findConflictingEntity(
  newNorm: string,
  existingNorm: string,
  entityList: string[]
): { isConflict: boolean; oldEntity?: string; newEntity?: string } {
  const newEntity = entityList.find((e) => new RegExp(`\\b${escapeRegex(e)}\\b`, "i").test(newNorm));
  const oldEntity = entityList.find((e) => new RegExp(`\\b${escapeRegex(e)}\\b`, "i").test(existingNorm));

  if (newEntity && oldEntity && newEntity !== oldEntity) {
    return { isConflict: true, oldEntity, newEntity };
  }
  return { isConflict: false };
}

const KNOWN_TOPIC_QUALIFIERS = [
  "ml",
  "machine learning",
  "ai",
  "dsa",
  "algorithms",
  "competitive programming",
  "backend",
  "frontend",
  "fullstack",
  "mobile",
  "testing",
  "analytics",
  "caching",
  "scripting",
  "work",
  "personal",
  "web",
  "devops",
];

function extractTopicQualifier(normalizedText: string): string | null {
  const match = normalizedText.match(/\b(?:for|in)\s+([a-z0-9 ]{2,25})$/i);
  if (match) {
    const candidate = match[1].trim().toLowerCase();
    for (const q of KNOWN_TOPIC_QUALIFIERS) {
      if (candidate === q || candidate.startsWith(`${q} `)) {
        return q;
      }
    }
  }
  for (const q of KNOWN_TOPIC_QUALIFIERS) {
    if (new RegExp(`\\bfor\\s+${escapeRegex(q)}\\b`, "i").test(normalizedText)) {
      return q;
    }
  }
  return null;
}

/**
 * Pure conflict-detection helper (exported for deterministic offline unit tests).
 * Prevents topic-blind supersession (e.g., "Python for ML" vs "Java for DSA",
 * or "switched to Vim" vs "prefers MongoDB").
 */
export function detectMemoryConflict(
  newNormalized: string,
  existingNormalized: string
): { isConflict: boolean; category?: "language" | "database" | "framework" } {
  const newTopic = extractTopicQualifier(newNormalized);
  const existingTopic = extractTopicQualifier(existingNormalized);

  // Explicit preferences on DIFFERENT topics do NOT supersede each other
  if (newTopic && existingTopic && newTopic !== existingTopic) {
    return { isConflict: false };
  }

  // If one specifies a narrow topic (e.g. "for dsa") and the other is general or different,
  // do not blindly overwrite unless both share the topic or neither has a topic qualifier.
  if (Boolean(newTopic) !== Boolean(existingTopic)) {
    return { isConflict: false };
  }

  const langConflict = findConflictingEntity(newNormalized, existingNormalized, TECH_LANGUAGES);
  if (langConflict.isConflict) {
    return { isConflict: true, category: "language" };
  }

  const dbConflict = findConflictingEntity(newNormalized, existingNormalized, DATABASES);
  if (dbConflict.isConflict) {
    return { isConflict: true, category: "database" };
  }

  const frameworkConflict = findConflictingEntity(newNormalized, existingNormalized, UI_FRAMEWORKS);
  if (frameworkConflict.isConflict) {
    return { isConflict: true, category: "framework" };
  }

  // Direct "switched" cue only supersedes when both memories share the same known entity category
  if (newNormalized.includes("switched") && (existingNormalized.includes("prefer") || existingNormalized.includes("uses"))) {
    const sharesCategory = [TECH_LANGUAGES, DATABASES, UI_FRAMEWORKS].some((list) => {
      const hasNew = list.some((e) => new RegExp(`\\b${escapeRegex(e)}\\b`, "i").test(newNormalized));
      const hasOld = list.some((e) => new RegExp(`\\b${escapeRegex(e)}\\b`, "i").test(existingNormalized));
      return hasNew && hasOld;
    });
    if (sharesCategory) {
      return { isConflict: true };
    }
  }

  return { isConflict: false };
}

/**
 * Persists an extracted memory draft with deduplication, topic-aware supersession, and tenant isolation.
 */
export async function persistMemory(
  userId: string,
  draft: PersistMemoryInput,
  tenantId?: string
): Promise<PersistMemoryResult> {
  if (!userId) {
    throw new Error("userId is required to persist memory");
  }

  const effectiveTenantId = tenantId || userId;
  const rawContent = (draft.content || "").trim();
  if (!rawContent) {
    throw new Error("Memory content cannot be empty");
  }

  const normalized = normalizeMemoryContent(rawContent);
  const memoryType = (draft.memoryType || "PREFERENCE").toUpperCase() as MemoryType;
  const scope: MemoryScope = draft.scope || "USER";
  const confidence = typeof draft.confidence === "number" ? Math.min(Math.max(0, draft.confidence), 1) : 1.0;
  const importance = typeof draft.importance === "number" ? Math.min(Math.max(0, draft.importance), 1) : 0.5;

  // 1. Exact / Normalized Deduplication Check
  const existingActive = await Memory.find({
    tenantId: effectiveTenantId,
    userId,
    scope,
    scopeId: draft.scopeId || undefined,
    status: { $in: ["ACTIVE", "active"] },
  }).sort({ updatedAt: -1 });

  for (const existing of existingActive) {
    const existingNorm = existing.normalizedContent || normalizeMemoryContent(existing.content);
    if (existingNorm === normalized) {
      if (confidence > existing.confidence) {
        existing.confidence = confidence;
      }
      existing.usageCount = (existing.usageCount || 0) + 1;
      existing.lastAccessedAt = new Date();
      await existing.save();

      return {
        memory: existing,
        action: "deduplicated",
      };
    }
  }

  // 2. Topic-Aware Conflict Detection & Supersession
  let supersededExisting: IMemory | null = null;

  if (memoryType === "PREFERENCE" || memoryType === "PROJECT_CONTEXT" || memoryType === "DECISION") {
    for (const existing of existingActive) {
      const existingNorm = existing.normalizedContent || normalizeMemoryContent(existing.content);
      const conflict = detectMemoryConflict(normalized, existingNorm);
      if (conflict.isConflict) {
        supersededExisting = existing;
        break;
      }
    }
  }

  // 3. Create the new Active memory record
  const newMemory = new Memory({
    tenantId: effectiveTenantId,
    userId,
    scope,
    scopeId: draft.scopeId,
    memoryType,
    type: memoryType,
    content: rawContent,
    normalizedContent: normalized,
    confidence,
    importance,
    status: "ACTIVE",
    sourceMessageId: draft.sourceMessageId,
    sourceConversationId: draft.sourceConversationId,
    sourceItemId: draft.sourceItemId,
    eventTime: draft.eventTime || (memoryType === "EPISODIC_EVENT" ? new Date() : undefined),
    supersedesMemoryId: supersededExisting ? (supersededExisting._id as mongoose.Types.ObjectId) : undefined,
    metadata: draft.metadata,
    provenance: {
      sourceType: draft.sourceType || "USER_MESSAGE",
      sourceMessageId: draft.sourceMessageId,
      sourceConversationId: draft.sourceConversationId,
      sourceItemId: draft.sourceItemId,
      extractedAt: new Date(),
      extractionMethod: draft.extractionMethod || "DETERMINISTIC",
      confidence,
    },
    lastAccessedAt: new Date(),
    lastUsedAt: new Date(),
    usageCount: 1,
  });

  await newMemory.save();

  // 4. If superseded an older memory, link and mark older as SUPERSEDED
  if (supersededExisting) {
    supersededExisting.status = "SUPERSEDED";
    supersededExisting.supersededByMemoryId = newMemory._id as mongoose.Types.ObjectId;
    await supersededExisting.save();

    console.log(
      `[MemoryPersistenceService] Memory ${supersededExisting._id} superseded by ${newMemory._id} ("${supersededExisting.content}" -> "${newMemory.content}")`
    );

    return {
      memory: newMemory,
      action: "superseded",
      supersededMemoryId: (supersededExisting._id as any).toString(),
    };
  }

  return {
    memory: newMemory,
    action: "created",
  };
}

/**
 * Explicitly deletes a single memory by ID with strict tenant/user authorization.
 */
export async function deleteMemoryById(
  userId: string,
  memoryId: string,
  tenantId?: string
): Promise<{ success: boolean; deletedCount: number }> {
  if (!userId || !memoryId || !mongoose.Types.ObjectId.isValid(memoryId)) {
    return { success: false, deletedCount: 0 };
  }

  const query: any = {
    _id: memoryId,
    userId,
    status: { $nin: ["DELETED", "deleted"] },
  };
  if (tenantId) {
    query.tenantId = tenantId;
  }

  const result = await Memory.updateOne(query, {
    $set: { status: "DELETED" },
  });

  return {
    success: result.modifiedCount > 0,
    deletedCount: result.modifiedCount,
  };
}

/**
 * Bulk deletes memories by scope (e.g. all memories in a specific project or conversation).
 */
export async function deleteMemoriesByScope(
  userId: string,
  scope: MemoryScope,
  scopeId?: string,
  tenantId?: string
): Promise<{ success: boolean; deletedCount: number }> {
  if (!userId || !scope) {
    return { success: false, deletedCount: 0 };
  }

  const query: any = {
    userId,
    scope,
    status: { $nin: ["DELETED", "deleted"] },
  };
  if (scopeId) {
    query.scopeId = scopeId;
  }
  if (tenantId) {
    query.tenantId = tenantId;
  }

  const result = await Memory.updateMany(query, {
    $set: { status: "DELETED" },
  });

  return {
    success: true,
    deletedCount: result.modifiedCount,
  };
}

/**
 * Bulk deletes memories by type (e.g. delete all PREFERENCE memories).
 */
export async function deleteMemoriesByType(
  userId: string,
  memoryType: MemoryType,
  tenantId?: string
): Promise<{ success: boolean; deletedCount: number }> {
  if (!userId || !memoryType) {
    return { success: false, deletedCount: 0 };
  }

  const upperType = memoryType.toUpperCase();
  const query: any = {
    userId,
    $or: [{ memoryType: upperType }, { type: upperType }, { memoryType }, { type: memoryType }],
    status: { $nin: ["DELETED", "deleted"] },
  };
  if (tenantId) {
    query.tenantId = tenantId;
  }

  const result = await Memory.updateMany(query, {
    $set: { status: "DELETED" },
  });

  return {
    success: true,
    deletedCount: result.modifiedCount,
  };
}

/**
 * Deletes all memories belonging to a user (GDPR / account reset).
 */
export async function deleteAllUserMemories(
  userId: string,
  tenantId?: string
): Promise<{ success: boolean; deletedCount: number }> {
  if (!userId) {
    return { success: false, deletedCount: 0 };
  }

  const query: any = {
    userId,
    status: { $nin: ["DELETED", "deleted"] },
  };
  if (tenantId) {
    query.tenantId = tenantId;
  }

  const result = await Memory.updateMany(query, {
    $set: { status: "DELETED" },
  });

  return {
    success: true,
    deletedCount: result.modifiedCount,
  };
}

/**
 * Retrieves memories for a user with scope and status filtering.
 */
export async function getActiveMemories(
  userId: string,
  options: {
    tenantId?: string;
    scope?: MemoryScope;
    scopeId?: string;
    memoryType?: MemoryType;
    limit?: number;
  } = {}
): Promise<IMemory[]> {
  if (!userId) return [];

  const query: any = {
    userId,
    status: { $in: ["ACTIVE", "active"] },
  };

  if (options.tenantId) {
    query.tenantId = options.tenantId;
  }
  if (options.scope) {
    query.scope = options.scope;
  }
  if (options.scopeId) {
    query.scopeId = options.scopeId;
  }
  if (options.memoryType) {
    const upper = options.memoryType.toUpperCase();
    query.$or = [{ memoryType: upper }, { type: upper }];
  }

  const limit = Math.min(options.limit || 50, 100);
  return await Memory.find(query).sort({ updatedAt: -1 }).limit(limit);
}
