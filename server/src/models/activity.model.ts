import mongoose, { Document, Schema } from "mongoose";

export type ActivityAction =
  | "document_uploaded"
  | "document_processed"
  | "collection_created"
  | "flashcards_created"
  | "quiz_created"
  | "quiz_completed"
  | "note_created"
  | "chat_started";

export interface IActivity extends Document {
  userId: string;
  action: ActivityAction;
  title: string;
  details?: Record<string, any>;
  itemId?: mongoose.Types.ObjectId;
  createdAt: Date;
}

const ActivitySchema = new Schema<IActivity>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    action: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    details: {
      type: Schema.Types.Mixed,
    },
    itemId: {
      type: Schema.Types.ObjectId,
      ref: "Item",
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  }
);

ActivitySchema.index({ userId: 1, createdAt: -1 });

const Activity =
  mongoose.models.Activity || mongoose.model<IActivity>("Activity", ActivitySchema);

export default Activity;
