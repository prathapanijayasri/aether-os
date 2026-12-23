import mongoose, { Document, Schema } from "mongoose";

export interface INote extends Document {
  userId: string;
  itemId?: mongoose.Types.ObjectId;
  title: string;
  content: string;
  tags?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const NoteSchema = new Schema<INote>(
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
    content: {
      type: String,
      required: true,
    },
    tags: [{ type: String }],
  },
  {
    timestamps: true,
  }
);

NoteSchema.index({ userId: 1, createdAt: -1 });

const Note = mongoose.models.Note || mongoose.model<INote>("Note", NoteSchema);

export default Note;
