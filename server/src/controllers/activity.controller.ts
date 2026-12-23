import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Activity from "../models/activity.model.js";
import { MAX_ACTIVITY_LIMIT, parseStrictBoundedInt } from "../utils/validation.js";

// GET /api/activity
export const listActivities = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const parsedLimit = parseStrictBoundedInt(req.query.limit, 20, 1, MAX_ACTIVITY_LIMIT);
  if (!parsedLimit.ok) {
    return res.status(400).json({ success: false, error: `limit: ${parsedLimit.error}` });
  }

  try {
    const activities = await Activity.find({ userId }).sort({ createdAt: -1 }).limit(parsedLimit.value);
    return res.status(200).json({ success: true, data: activities });
  } catch (err: any) {
    console.error("listActivities error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch activity feed" });
  }
};
