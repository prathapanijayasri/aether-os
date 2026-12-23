import mongoose, { Document, Schema } from "mongoose";

export type MemoryType =
  | "FACT"
  | "PREFERENCE"
  | "GOAL"
  | "DECISION"
  | "PROJECT_CONTEXT"
  | "USER_PROFILE"
  | "EPISODIC_EVENT"
  // Legacy types
  | "preference"
  | "goal"
  | "project_context"
  | "personal_context"
  | "learning_context"
  | "instruction";

export type MemoryScope = "USER" | "CONVERSATION" | "PROJECT" | "TENANT";

export type MemorySource =
  | "USER_MESSAGE"
  | "ASSISTANT_INFERENCE"
  | "IMPORTED"
  | "EPISODIC_ACTION"
  | "DOCUMENT"
  // Legacy
  | "explicit_user"
  | "inferred"
  | "imported";

export type MemoryStatus =
  | "ACTIVE"
  | "PENDING_CONFIRMATION"
  | "SUPERSEDED"
  | "DELETED"
  // Legacy
  | "active"
  | "pending_confirmation"
  | "superseded"
  | "deleted";

export interface IMemoryProvenance {
  sourceType: "USER_MESSAGE" | "ASSISTANT_INFERENCE" | "IMPORTED" | "EPISODIC_ACTION" | "DOCUMENT";
  sourceMessageId?: string;
  sourceConversationId?: string;
  sourceItemId?: string;
  extractedAt: Date;
  extractionMethod: "DETERMINISTIC" | "LLM_ASSISTED";
  confidence: number;
}

export interface IMemory extends Document {
  tenantId: string;
  userId: string;
  scope: MemoryScope;
  scopeId?: string;
  memoryType: MemoryType;
  type: MemoryType; // Alias for backward compatibility
  content: string;
  normalizedContent: string;
  confidence: number;
  importance: number;
  status: MemoryStatus;
  sourceMessageId?: string;
  sourceConversationId?: string;
  sourceItemId?: string;
  eventTime?: Date;
  supersedesMemoryId?: mongoose.Types.ObjectId;
  supersededByMemoryId?: mongoose.Types.ObjectId;
  metadata?: Record<string, any>;
  provenance?: IMemoryProvenance;
  lastAccessedAt?: Date;
  lastUsedAt?: Date;
  usageCount: number;
  expiresAt?: Date;
  // Legacy fields
  source: MemorySource;
  conversationId?: string;
  messageId?: string;
  category?: string;
  key?: string;
  value?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ProvenanceSchema = new Schema<IMemoryProvenance>(
  {
    sourceType: {
      type: String,
      enum: ["USER_MESSAGE", "ASSISTANT_INFERENCE", "IMPORTED", "EPISODIC_ACTION", "DOCUMENT"],
      required: true,
      default: "USER_MESSAGE",
    },
    sourceMessageId: { type: String },
    sourceConversationId: { type: String },
    sourceItemId: { type: String },
    extractedAt: { type: Date, default: Date.now },
    extractionMethod: {
      type: String,
      enum: ["DETERMINISTIC", "LLM_ASSISTED"],
      default: "DETERMINISTIC",
    },
    confidence: { type: Number, min: 0, max: 1, default: 1.0 },
  },
  { _id: false }
);

const MemorySchema = new Schema<IMemory>(
  {
    tenantId: {
      type: String,
      required: true,
      index: true,
      default: function (this: any) {
        return this.userId;
      },
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    scope: {
      type: String,
      enum: ["USER", "CONVERSATION", "PROJECT", "TENANT"],
      required: true,
      default: "USER",
      index: true,
    },
    scopeId: {
      type: String,
      index: true,
    },
    memoryType: {
      type: String,
      enum: [
        "FACT",
        "PREFERENCE",
        "GOAL",
        "DECISION",
        "PROJECT_CONTEXT",
        "USER_PROFILE",
        "EPISODIC_EVENT",
        "preference",
        "goal",
        "project_context",
        "personal_context",
        "learning_context",
        "instruction",
      ],
      index: true,
    },
    type: {
      type: String,
      index: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    normalizedContent: {
      type: String,
      trim: true,
      index: true,
    },
    confidence: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 1.0,
    },
    importance: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 0.5,
    },
    status: {
      type: String,
      enum: [
        "ACTIVE",
        "PENDING_CONFIRMATION",
        "SUPERSEDED",
        "DELETED",
        "active",
        "pending_confirmation",
        "superseded",
        "deleted",
      ],
      required: true,
      default: "ACTIVE",
      index: true,
    },
    sourceMessageId: { type: String },
    sourceConversationId: { type: String },
    sourceItemId: { type: String },
    eventTime: { type: Date },
    supersedesMemoryId: {
      type: Schema.Types.ObjectId,
      ref: "Memory",
    },
    supersededByMemoryId: {
      type: Schema.Types.ObjectId,
      ref: "Memory",
    },
    metadata: { type: Schema.Types.Mixed },
    provenance: { type: ProvenanceSchema },
    lastAccessedAt: { type: Date },
    lastUsedAt: { type: Date },
    usageCount: { type: Number, default: 0 },
    expiresAt: { type: Date },
    // Legacy fields
    source: {
      type: String,
      enum: [
        "USER_MESSAGE",
        "ASSISTANT_INFERENCE",
        "IMPORTED",
        "EPISODIC_ACTION",
        "DOCUMENT",
        "explicit_user",
        "inferred",
        "imported",
      ],
      default: "explicit_user",
    },
    conversationId: { type: String },
    messageId: { type: String },
    category: { type: String },
    key: { type: String, trim: true },
    value: { type: String, trim: true },
  },
  {
    timestamps: true,
  }
);

/**
 * Normalizes content for exact deduplication and indexing
 */
export function normalizeMemoryContent(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Pre-validate hook
MemorySchema.pre("validate", function () {
  if (!this.tenantId && this.userId) {
    this.tenantId = this.userId;
  }
  if (!this.content && this.key && this.value) {
    this.content = `${this.key}: ${this.value}`;
  }
  if (!this.normalizedContent && this.content) {
    this.normalizedContent = normalizeMemoryContent(this.content);
  }

  // Sync memoryType and type
  const rawType = this.memoryType || this.type || (this.category ? (this.category === "learning_goal" ? "GOAL" : "PREFERENCE") : "PREFERENCE");
  const upperType = rawType.toUpperCase();
  const validUpper: MemoryType[] = ["FACT", "PREFERENCE", "GOAL", "DECISION", "PROJECT_CONTEXT", "USER_PROFILE", "EPISODIC_EVENT"];
  if (validUpper.includes(upperType as MemoryType)) {
    this.memoryType = upperType as MemoryType;
  } else {
    this.memoryType = rawType as MemoryType;
  }
  this.type = this.memoryType;

  // Sync status
  if (this.status) {
    const upperStatus = this.status.toUpperCase();
    if (["ACTIVE", "PENDING_CONFIRMATION", "SUPERSEDED", "DELETED"].includes(upperStatus)) {
      this.status = upperStatus as MemoryStatus;
    }
  } else {
    this.status = "ACTIVE";
  }

  // Populate provenance if missing
  if (!this.provenance && (this.sourceMessageId || this.sourceConversationId || this.source)) {
    this.provenance = {
      sourceType: (this.source === "inferred" ? "ASSISTANT_INFERENCE" : "USER_MESSAGE") as any,
      sourceMessageId: this.sourceMessageId || this.messageId,
      sourceConversationId: this.sourceConversationId || this.conversationId,
      sourceItemId: this.sourceItemId,
      extractedAt: new Date(),
      extractionMethod: "DETERMINISTIC",
      confidence: this.confidence ?? 1.0,
    };
  }
});

// Middleware on queries to ensure case-insensitivity between "ACTIVE"/"active", "SUPERSEDED"/"superseded", etc.
function normalizeQueryFilters(this: any) {
  const query = this.getQuery();
  if (!query) return;

  if (query.status === "active" || query.status === "ACTIVE") {
    query.status = { $in: ["ACTIVE", "active"] };
  } else if (query.status === "superseded" || query.status === "SUPERSEDED") {
    query.status = { $in: ["SUPERSEDED", "superseded"] };
  } else if (query.status === "deleted" || query.status === "DELETED") {
    query.status = { $in: ["DELETED", "deleted"] };
  } else if (query.status && query.status.$ne && (query.status.$ne === "deleted" || query.status.$ne === "DELETED")) {
    query.status = { $nin: ["DELETED", "deleted"] };
  }

  // Support case-insensitive query for type / memoryType without overwriting existing $or/$and conditions
  const extraAndClauses: any[] = [];
  if (query.type && typeof query.type === "string") {
    extraAndClauses.push({
      $or: [
        { type: query.type },
        { type: query.type.toUpperCase() },
        { type: query.type.toLowerCase() },
        { memoryType: query.type },
        { memoryType: query.type.toUpperCase() },
        { memoryType: query.type.toLowerCase() },
      ],
    });
    delete query.type;
  }
  if (query.memoryType && typeof query.memoryType === "string") {
    extraAndClauses.push({
      $or: [
        { memoryType: query.memoryType },
        { memoryType: query.memoryType.toUpperCase() },
        { memoryType: query.memoryType.toLowerCase() },
        { type: query.memoryType },
        { type: query.memoryType.toUpperCase() },
        { type: query.memoryType.toLowerCase() },
      ],
    });
    delete query.memoryType;
  }
  if (extraAndClauses.length > 0) {
    const existingAnd = Array.isArray(query.$and) ? query.$and : [];
    query.$and = [...existingAnd, ...extraAndClauses];
  }
}

MemorySchema.pre("find", normalizeQueryFilters);
MemorySchema.pre("findOne", normalizeQueryFilters);
MemorySchema.pre("countDocuments", normalizeQueryFilters);

// Compound indexes
MemorySchema.index({ tenantId: 1, userId: 1, status: 1 });
MemorySchema.index({ userId: 1, scope: 1, scopeId: 1, status: 1 });
MemorySchema.index({ userId: 1, memoryType: 1, status: 1 });
MemorySchema.index({ userId: 1, status: 1, type: 1 });
MemorySchema.index({ userId: 1, updatedAt: -1 });
MemorySchema.index({ supersedesMemoryId: 1 });
MemorySchema.index({ supersededByMemoryId: 1 });
MemorySchema.index({ userId: 1, normalizedContent: 1, status: 1 });

const Memory = mongoose.models.Memory || mongoose.model<IMemory>("Memory", MemorySchema);

export { Memory };
export default Memory;
