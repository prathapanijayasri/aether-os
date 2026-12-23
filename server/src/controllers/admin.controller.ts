import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import User from "../models/user.model.js";
import Activity from "../models/activity.model.js";

export const getAdminStats = async (req: Request, res: Response) => {
  let auth: any;
  try {
    auth = getAuth(req);
  } catch (_e) {
    auth = (req as any).auth || {};
  }
  const userId = auth?.userId;
  const sessionClaims = auth?.sessionClaims;
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  // Verify admin privileges via ADMIN_USER_IDS whitelist or session role (FAIL CLOSED)
  const adminIds = (process.env.ADMIN_USER_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const isRoleAdmin = (sessionClaims as any)?.metadata?.role === "admin";
  const isWhitelisted = adminIds.length > 0 && adminIds.includes(userId);
  const isAuthorized = isRoleAdmin || isWhitelisted;

  if (!isAuthorized) {
    return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required" });
  }

  try {
    const [totalUsers, totalItems, totalChunks, recentActivities] = await Promise.all([
      User.countDocuments(),
      Item.countDocuments(),
      Chunk.countDocuments(),
      Activity.find().sort({ createdAt: -1 }).limit(15).lean(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        totalUsers,
        totalItems,
        totalChunks,
        systemHealth: "Optimal",
        uptimeSeconds: process.uptime(),
        recentActivities,
      },
    });
  } catch (err: any) {
    console.error("getAdminStats error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch admin stats" });
  }
};
