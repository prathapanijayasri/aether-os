import mongoose, { Document, Schema } from "mongoose";

export type ItemType = "link" | "pdf" | "youtube" | "note" | "github";
export type ItemStatus = "pending" | "processing" | "ready" | "failed";

export interface IItem extends Document {
  userId: string;
  type: ItemType;
  title: string;
  originalUrl?: string;
  storageKey?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  status: ItemStatus;
  errorMessage?: string;
  summary?: string;
  tags?: string[];
  collectionId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ItemSchema = new Schema<IItem>(
  {
    // Clerk user ID — all queries filter by this field first
    userId: {
      type: String,
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["link", "pdf", "youtube", "note", "github"],
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    // For links: the submitted URL
    originalUrl: {
      type: String,
      trim: true,
    },
    // For PDFs: the R2 object key — used to retrieve/delete the file
    storageKey: {
      type: String,
    },
    // Original filename from the upload
    fileName: {
      type: String,
    },
    // File size in bytes
    fileSize: {
      type: Number,
    },
    // MIME type e.g. "application/pdf"
    mimeType: {
      type: String,
    },
    // AI processing status — starts pending, AI workers update it later
    status: {
      type: String,
      enum: ["pending", "processing", "ready", "failed"],
      default: "pending",
    },
    // Failure reason or error message if status is failed
    errorMessage: {
      type: String,
    },
    // AI-generated summary after ingestion
    summary: {
      type: String,
    },
    // AI-generated automatic tags
    tags: [
      {
        type: String,
        trim: true,
      },
    ],
    // Optional reference to a Collection/Folder
    collectionId: {
      type: Schema.Types.ObjectId,
      ref: "Collection",
      index: true,
    },
  },
  {
    timestamps: true, // adds createdAt + updatedAt automatically
  }
);

// Compound indexes
ItemSchema.index({ userId: 1, createdAt: -1 });
ItemSchema.index({ userId: 1, collectionId: 1 });
ItemSchema.index({ userId: 1, tags: 1 });

const Item =
  mongoose.models.Item || mongoose.model<IItem>("Item", ItemSchema);

export default Item;
