import mongoose, { Document, Schema } from "mongoose";

export interface IChunk extends Document {
  itemId: mongoose.Types.ObjectId;
  userId: string;
  chunkIndex: number;
  text: string;
  embedding?: number[];
  embeddingProvider?: string;
  embeddingModel?: string;
  embeddingVersion?: string;
  createdAt: Date;
}

const ChunkSchema = new Schema<IChunk>(
  {
    itemId: {
      type: Schema.Types.ObjectId,
      ref: "Item",
      required: true,
      index: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: false,
    },
    embeddingProvider: {
      type: String,
      required: false,
    },
    embeddingModel: {
      type: String,
      required: false,
    },
    embeddingVersion: {
      type: String,
      required: false,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  }
);

// Compound index to query chunks of an item in order
ChunkSchema.index({ itemId: 1, chunkIndex: 1 });
ChunkSchema.index({ userId: 1, text: "text" });

const Chunk = mongoose.models.Chunk || mongoose.model<IChunk>("Chunk", ChunkSchema);

export default Chunk;
