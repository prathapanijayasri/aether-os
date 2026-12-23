import mongoose from "mongoose";
import Conversation, { IConversation } from "../models/conversation.model.js";
import Message from "../models/message.model.js";

/**
 * Generates a clean 40-character maximum title from the first question.
 */
export function generateTitle(question: string): string {
  const clean = question.trim().replace(/[\r\n]+/g, " ");
  if (clean.length <= 40) {
    return clean;
  }
  return clean.substring(0, 37) + "...";
}

/**
 * Resolves an existing conversation scoped strictly to userId,
 * or creates a new one if conversationId is omitted.
 *
 * If conversationId is supplied but not found (or belongs to another user),
 * returns null to ensure security.
 */
export async function getOrCreateConversation(
  userId: string,
  conversationId?: string,
  initialQuestion?: string
): Promise<IConversation | null> {
  if (conversationId && typeof conversationId === "string") {
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      return null;
    }
    const conversation = await Conversation.findOne({ _id: conversationId, userId });
    return conversation || null;
  }

  // Create new conversation
  const title = initialQuestion ? generateTitle(initialQuestion) : "New Conversation";
  const conversation = await Conversation.create({
    userId,
    title,
    lastMessageAt: new Date(),
  });
  return conversation;
}

/**
 * Loads recent conversation history bounded to a limit (default 6),
 * in chronological order, scoped to role and content.
 */
export async function loadRecentConversationHistory(
  conversationId: string | mongoose.Types.ObjectId,
  limit: number = 6
): Promise<{ role: "user" | "assistant"; content: string }[]> {
  const rawHistory = await Message.find({ conversationId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return rawHistory
    .reverse()
    .map((m: any) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));
}

/**
 * Saves a user message to MongoDB.
 */
export async function saveUserMessage(
  conversationId: string | mongoose.Types.ObjectId,
  content: string
) {
  return await Message.create({
    conversationId,
    role: "user",
    content,
  });
}

/**
 * Saves an assistant message to MongoDB and updates conversation lastMessageAt.
 */
export async function saveAssistantMessage(
  conversationId: string | mongoose.Types.ObjectId,
  content: string,
  options?: {
    sources?: any[];
    agentRunId?: mongoose.Types.ObjectId | string;
    agentSteps?: any[];
    telemetry?: any;
  }
) {
  const messageData: any = {
    conversationId,
    role: "assistant",
    content,
  };

  if (options?.sources && options.sources.length > 0) {
    messageData.sources = options.sources;
  }
  if (options?.agentRunId) {
    messageData.agentRunId = options.agentRunId;
  }
  if (options?.agentSteps && options.agentSteps.length > 0) {
    messageData.agentSteps = options.agentSteps;
  }
  if (options?.telemetry) {
    messageData.telemetry = options.telemetry;
  }

  const message = await Message.create(messageData);

  await Conversation.findByIdAndUpdate(conversationId, {
    lastMessageAt: new Date(),
  });

  return message;
}
