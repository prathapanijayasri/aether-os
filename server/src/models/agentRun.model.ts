import mongoose, { Document, Schema } from "mongoose";
import type { AgentTelemetry } from "../services/agent/agentTypes.js";

export interface IAgentStepPersisted {
  stepIndex: number;
  tool: string;
  sanitizedInput?: string;
  resultCount?: number;
  evidenceItemIds?: string[];
  evaluation?: {
    sufficient: boolean;
    confidence: number;
    evidenceQuality: "sufficient" | "weak" | "irrelevant" | "conflicting";
  };
  latencyMs?: number;
  statusSummary: string;
  createdAt: Date;
}

export interface IAgentSourcePersisted {
  itemId?: string;
  type?: "knowledge" | "memory" | "web" | "graph";
  title: string;
  text: string;
  url?: string;
  domain?: string;
  publishedAt?: string;
  retrievedAt?: string;
  score?: number;
}

export interface IAgentPlanPersisted {
  planId?: string;
  taskType?: string;
  skillId?: string;
  status?: "pending" | "running" | "completed" | "failed" | "cancelled";
  stepsTotal?: number;
  stepsCompleted?: number;
  stepsFailed?: number;
  replans?: number;
  startedAt?: Date;
  completedAt?: Date;
}

export interface IAgentRun extends Document {
  userId: string;
  conversationId?: mongoose.Types.ObjectId;
  correlationId: string;
  originalQuestion: string;
  status: "running" | "completed" | "failed" | "cancelled";
  startedAt: Date;
  completedAt?: Date;
  iterations: number;
  steps: IAgentStepPersisted[];
  sources: IAgentSourcePersisted[];
  telemetry?: AgentTelemetry;
  plan?: IAgentPlanPersisted;
  finalAnswer?: string;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AgentStepSchema = new Schema(
  {
    stepIndex: { type: Number, required: true },
    tool: { type: String, required: true },
    sanitizedInput: { type: String },
    resultCount: { type: Number, default: 0 },
    evidenceItemIds: [{ type: String }],
    evaluation: {
      sufficient: { type: Boolean },
      confidence: { type: Number },
      evidenceQuality: { type: String, enum: ["sufficient", "weak", "irrelevant", "conflicting"] },
    },
    latencyMs: { type: Number },
    statusSummary: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const AgentSourceSchema = new Schema(
  {
    itemId: { type: String },
    type: { type: String, enum: ["knowledge", "memory", "web", "graph"], default: "knowledge" },
    title: { type: String, required: true },
    text: { type: String, required: true },
    url: { type: String },
    domain: { type: String },
    publishedAt: { type: String },
    retrievedAt: { type: String },
    score: { type: Number },
  },
  { _id: false }
);

const AgentTelemetrySchema = new Schema(
  {
    decisionCalls: { type: Number, default: 0 },
    evaluatorCalls: { type: Number, default: 0 },
    finalAnswerCalls: { type: Number, default: 0 },
    webSearchCalls: { type: Number, default: 0 },
    webSearchLatencyMs: { type: Number, default: 0 },
    graphSearchCalls: { type: Number, default: 0 },
    graphSearchLatencyMs: { type: Number, default: 0 },
    totalLlmCalls: { type: Number, default: 0 },
    totalLatencyMs: { type: Number, default: 0 },
    totalPromptTokens: { type: Number, default: 0 },
    totalCompletionTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: null },
    promptVersion: { type: String },
    contextBreakdown: { type: Schema.Types.Mixed },
    parallelStepLatencySavedMs: { type: Number, default: 0 },
    budgetRejections: { type: Number, default: 0 },
    contextualized: { type: Boolean, default: false },
    contextualizationReason: { type: String },
    retrievalQuery: { type: String },
    contextMessageCount: { type: Number, default: 0 },
    contextualizationLatencyMs: { type: Number, default: 0 },
  },
  { _id: false }
);

const AgentPlanSchema = new Schema(
  {
    planId: { type: String },
    taskType: { type: String },
    skillId: { type: String },
    status: {
      type: String,
      enum: ["pending", "running", "completed", "failed", "cancelled"],
    },
    stepsTotal: { type: Number, default: 0 },
    stepsCompleted: { type: Number, default: 0 },
    stepsFailed: { type: Number, default: 0 },
    replans: { type: Number, default: 0 },
    startedAt: { type: Date },
    completedAt: { type: Date },
  },
  { _id: false }
);

const AgentRunSchema: Schema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", index: true },
    correlationId: { type: String, required: true, index: true },
    originalQuestion: { type: String, required: true },
    status: {
      type: String,
      enum: ["running", "completed", "failed", "cancelled"],
      default: "running",
      index: true,
    },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date },
    iterations: { type: Number, default: 0 },
    steps: [AgentStepSchema],
    sources: [AgentSourceSchema],
    telemetry: AgentTelemetrySchema,
    plan: AgentPlanSchema,
    finalAnswer: { type: String },
    error: { type: String },
  },
  {
    timestamps: true,
  }
);

const AgentRun =
  mongoose.models.AgentRun ||
  mongoose.model<IAgentRun>("AgentRun", AgentRunSchema);

export type AgentRunStatus = "running" | "completed" | "failed" | "cancelled";

/**
 * Atomically transitions an AgentRun status using compare-and-swap.
 * Prevents race conditions and overwriting terminal states.
 */
export async function transitionAgentRunStatus(
  runId: string | mongoose.Types.ObjectId,
  fromStatus: AgentRunStatus | AgentRunStatus[],
  toStatus: AgentRunStatus,
  updateData: Record<string, any> = {}
): Promise<IAgentRun | null> {
  const statusCondition = Array.isArray(fromStatus)
    ? { $in: fromStatus }
    : fromStatus;

  const result = await AgentRun.findOneAndUpdate(
    { _id: runId, status: statusCondition },
    {
      $set: {
        status: toStatus,
        ...updateData,
      },
    },
    { new: true }
  ).exec();

  return result as unknown as IAgentRun | null;
}

/**
 * Recovers stale agent runs that were interrupted or crashed while in 'running' state.
 */
export async function recoverStaleAgentRuns(thresholdMs?: number): Promise<number> {
  const timeoutMs =
    thresholdMs ??
    parseInt(process.env.AGENT_RUN_STALE_MS || "300000", 10); // default 5 minutes
  const cutoff = new Date(Date.now() - timeoutMs);

  const res = await AgentRun.updateMany(
    {
      status: "running",
      updatedAt: { $lt: cutoff },
    },
    {
      $set: {
        status: "failed",
        error: "Agent execution expired without completion.",
        completedAt: new Date(),
      },
    }
  ).exec();

  return res.modifiedCount || 0;
}

/**
 * Finds an active (running) agent run for a given user and optional conversation.
 */
export async function findActiveAgentRun(
  userId: string,
  conversationId?: string | mongoose.Types.ObjectId,
  correlationId?: string
): Promise<IAgentRun | null> {
  const query: Record<string, any> = {
    userId,
    status: "running",
  };

  if (conversationId) {
    query.conversationId = conversationId;
  }
  if (correlationId) {
    query.correlationId = correlationId;
  }

  return AgentRun.findOne(query).sort({ startedAt: -1 }).exec();
}

export { AgentRun, AgentTelemetrySchema };
export default AgentRun;

