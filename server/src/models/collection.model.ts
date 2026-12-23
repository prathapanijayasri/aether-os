import mongoose, { Document, Schema } from "mongoose";

export interface ICollection extends Document {
  userId: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CollectionSchema = new Schema<ICollection>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    color: {
      type: String,
      default: "#8B5CF6", // Default violet color
    },
    icon: {
      type: String,
      default: "Folder",
    },
  },
  {
    timestamps: true,
  }
);

// Index collection per user
CollectionSchema.index({ userId: 1, name: 1 });

const Collection =
  mongoose.models.Collection || mongoose.model<ICollection>("Collection", CollectionSchema);

export default Collection;
