import mongoose, { Document, Schema } from "mongoose";

export interface IRelationSourceRef {
  itemId?: mongoose.Types.ObjectId | string;
  chunkId?: mongoose.Types.ObjectId | string;
  textSnippet?: string;
  extractedAt: Date;
}

export interface IKnowledgeRelation extends Document {
  userId: string;
  subjectEntityId: mongoose.Types.ObjectId;
  predicate: string;
  objectEntityId: mongoose.Types.ObjectId;
  confidence: number;
  status: "active" | "disputed" | "deprecated";
  sourceRefs: IRelationSourceRef[];
  createdAt: Date;
  updatedAt: Date;
}

const RelationSourceRefSchema = new Schema<IRelationSourceRef>(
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

const KnowledgeRelationSchema = new Schema<IKnowledgeRelation>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    subjectEntityId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeEntity",
      required: true,
      index: true,
    },
    predicate: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 100,
    },
    objectEntityId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeEntity",
      required: true,
      index: true,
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
      enum: ["active", "disputed", "deprecated"],
      default: "active",
      index: true,
    },
    sourceRefs: {
      type: [RelationSourceRefSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes ensuring strict tenant isolation and relational fast lookup
KnowledgeRelationSchema.index({
  userId: 1,
  subjectEntityId: 1,
  predicate: 1,
  objectEntityId: 1,
});
KnowledgeRelationSchema.index({ userId: 1, subjectEntityId: 1 });
KnowledgeRelationSchema.index({ userId: 1, objectEntityId: 1 });
KnowledgeRelationSchema.index({ userId: 1, predicate: 1 });
KnowledgeRelationSchema.index({ userId: 1, createdAt: -1 });

const KnowledgeRelation =
  mongoose.models.KnowledgeRelation ||
  mongoose.model<IKnowledgeRelation>("KnowledgeRelation", KnowledgeRelationSchema);

export default KnowledgeRelation;
