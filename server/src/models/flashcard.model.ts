import mongoose, { Document, Schema } from "mongoose";

export interface IFlashcard {
  front: string;
  back: string;
  hint?: string;
}

export interface IFlashcardSet extends Document {
  userId: string;
  itemId?: mongoose.Types.ObjectId;
  title: string;
  cards: IFlashcard[];
  createdAt: Date;
  updatedAt: Date;
}

const FlashcardSchema = new Schema<IFlashcard>({
  front: { type: String, required: true },
  back: { type: String, required: true },
  hint: { type: String },
});

const FlashcardSetSchema = new Schema<IFlashcardSet>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    itemId: {
      type: Schema.Types.ObjectId,
      ref: "Item",
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    cards: [FlashcardSchema],
  },
  {
    timestamps: true,
  }
);

FlashcardSetSchema.index({ userId: 1, createdAt: -1 });

const FlashcardSet =
  mongoose.models.FlashcardSet ||
  mongoose.model<IFlashcardSet>("FlashcardSet", FlashcardSetSchema);

export default FlashcardSet;
