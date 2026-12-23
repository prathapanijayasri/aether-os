import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import FlashcardSet from "../models/flashcard.model.js";
import Quiz, { IQuizAttempt } from "../models/quiz.model.js";
import Note from "../models/note.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import Activity from "../models/activity.model.js";

// GET /api/analytics/stats
export const getAnalyticsStats = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const [
      items,
      totalChunks,
      flashcardSetsCount,
      quizzes,
      notesCount,
      userConversations,
      recentActivities,
    ] = await Promise.all([
      Item.find({ userId }).lean(),
      Chunk.countDocuments({ userId }),
      FlashcardSet.countDocuments({ userId }),
      Quiz.find({ userId }).lean(),
      Note.countDocuments({ userId }),
      Conversation.find({ userId }).select("_id").lean(),
      Activity.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    const conversationIds = userConversations.map((c: any) => c._id);
    const conversationsCount = conversationIds.length;
    const messagesCount =
      conversationIds.length > 0
        ? await Message.countDocuments({ conversationId: { $in: conversationIds } })
        : 0;

    // Item type breakdown
    const typeCounts: Record<string, number> = {
      pdf: 0,
      youtube: 0,
      link: 0,
      note: 0,
      github: 0,
    };
    items.forEach((item: any) => {
      const itemType = item.type as string;
      if (typeCounts[itemType] !== undefined) {
        typeCounts[itemType]++;
      }
    });

    // Quiz statistics calculation
    let totalQuizAttempts = 0;
    let sumScorePercent = 0;
    quizzes.forEach((quiz: any) => {
      if (Array.isArray(quiz.attempts) && quiz.attempts.length > 0) {
        quiz.attempts.forEach((att: IQuizAttempt) => {
          if (
            att &&
            typeof att.total === "number" &&
            Number.isFinite(att.total) &&
            att.total > 0 &&
            typeof att.score === "number" &&
            Number.isFinite(att.score)
          ) {
            totalQuizAttempts++;
            sumScorePercent += (att.score / att.total) * 100;
          }
        });
      }
    });
    const avgQuizScore = totalQuizAttempts > 0 ? Math.round(sumScorePercent / totalQuizAttempts) : 0;

    // Tag distribution
    const tagCountMap: Record<string, number> = {};
    items.forEach((item: any) => {
      if (Array.isArray(item.tags)) {
        item.tags.forEach((tag: string) => {
          tagCountMap[tag] = (tagCountMap[tag] || 0) + 1;
        });
      }
    });

    const topTags = Object.entries(tagCountMap)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return res.status(200).json({
      success: true,
      data: {
        totalDocuments: items.length,
        typeCounts,
        totalChunks,
        studyMetrics: {
          flashcardSetsCount,
          quizzesCount: quizzes.length,
          totalQuizAttempts,
          avgQuizScore,
          notesCount,
        },
        aiMetrics: {
          conversationsCount,
          messagesCount,
        },
        topTags,
        recentActivities,
      },
    });
  } catch (err: any) {
    console.error("getAnalyticsStats error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch analytics statistics" });
  }
};
