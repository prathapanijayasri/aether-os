import mongoose, { Document, Schema } from "mongoose";

import type { IAgentSourcePersisted, IAgentStepPersisted } from "./agentRun.model.js";
import type { AgentTelemetry } from "../services/agent/agentTypes.js";

export interface IMessage extends Document {
  conversationId: mongoose.Types.ObjectId;
  role: "user" | "assistant";
  content: string;
  sources?: IAgentSourcePersisted[];
  agentRunId?: mongoose.Types.ObjectId;
  agentSteps?: IAgentStepPersisted[];
  telemetry?: AgentTelemetry;
  createdAt: Date;
}

const MessageSchema: Schema = new Schema(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    sources: [
      {
        itemId: { type: String },
        chunkId: { type: String },
        type: { type: String, enum: ["knowledge", "memory", "web", "graph"], default: "knowledge" },
        title: { type: String },
        text: { type: String },
        url: { type: String },
        domain: { type: String },
        publishedAt: { type: String },
        retrievedAt: { type: String },
        score: { type: Number },
        _id: false,
      },
    ],
    agentRunId: { type: Schema.Types.ObjectId, ref: "AgentRun" },
    agentSteps: { type: Array, default: undefined },
    telemetry: { type: Schema.Types.Mixed, default: undefined },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

const Message =
  mongoose.models.Message ||
  mongoose.model<IMessage>("Message", MessageSchema);

export default Message;
