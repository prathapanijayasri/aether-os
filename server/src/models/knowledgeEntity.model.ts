import mongoose, { Document, Schema } from "mongoose";

export type KnowledgeEntityType =
  | "person"
  | "project"
  | "organization"
  | "technology"
  | "programming_language"
  | "framework"
  | "database"
  | "service"
  | "library"
  | "concept"
  | "file"
  | "document"
  | "location"
  | "other"
  | string;

export interface IEntitySourceRef {
  itemId?: mongoose.Types.ObjectId | string;
  chunkId?: mongoose.Types.ObjectId | string;
  conversationId?: string;
  messageId?: string;
  textSnippet?: string;
  extractedAt: Date;
}

export interface IKnowledgeEntity extends Document {
  userId: string;
  canonicalName: string;
  normalizedName: string;
  entityType: KnowledgeEntityType;
  aliases: string[];
  description?: string;
  confidence: number;
  status: "active" | "deprecated" | "merged";
  sourceRefs: IEntitySourceRef[];
  createdAt: Date;
  updatedAt: Date;
}

const EntitySourceRefSchema = new Schema<IEntitySourceRef>(
  {
    itemId: {
      type: Schema.Types.ObjectId,
      ref: "Item",
      required: false,
    },
    chunkId: {
      type: Schema.Types.ObjectId,
      ref: "Chunk",
      required: false,
    },
    conversationId: {
      type: String,
      required: false,
    },
    messageId: {
      type: String,
      required: false,
    },
    textSnippet: {
      type: String,
      required: false,
      maxlength: 1000,
    },
    extractedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const KnowledgeEntitySchema = new Schema<IKnowledgeEntity>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    canonicalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 200,
    },
    entityType: {
      type: String,
      required: true,
      trim: true,
      default: "concept",
    },
    aliases: [
      {
        type: String,
        trim: true,
      },
    ],
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    confidence: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 1.0,
    },
    status: {
      type: String,
      enum: ["active", "deprecated", "merged"],
      default: "active",
      index: true,
    },
    sourceRefs: {
      type: [EntitySourceRefSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes ensuring strict tenant isolation and fast retrieval
KnowledgeEntitySchema.index({ userId: 1, normalizedName: 1 });
KnowledgeEntitySchema.index({ userId: 1, entityType: 1 });
KnowledgeEntitySchema.index({ userId: 1, createdAt: -1 });

const KnowledgeEntity =
  mongoose.models.KnowledgeEntity ||
  mongoose.model<IKnowledgeEntity>("KnowledgeEntity", KnowledgeEntitySchema);

export default KnowledgeEntity;
