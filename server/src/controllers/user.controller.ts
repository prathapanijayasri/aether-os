import { Request, Response } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import User from "../models/user.model.js";

/**
 * Gets the user profile from MongoDB, or syncs/creates it from Clerk details
 * on first login if it does not exist.
 */
export const getOrSyncProfile = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);

  if (!userId) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized: Missing authentication details",
    });
  }

  try {
    // 1. Look up user by Clerk ID
    let dbUser = await User.findOne({ clerkId: userId });

    // 2. If user does not exist, fetch from Clerk API and sync to MongoDB
    if (!dbUser) {
      console.log(`User ${userId} not found in MongoDB. Syncing from Clerk...`);
      
      const clerkUser = await clerkClient.users.getUser(userId);
      const email = clerkUser.emailAddresses[0]?.emailAddress;

      if (!email) {
        return res.status(400).json({
          success: false,
          error: "Sync failed: Clerk user has no primary email address",
        });
      }

      const name = `${clerkUser.firstName ?? ""} ${clerkUser.lastName ?? ""}`.trim();

      dbUser = await User.create({
        clerkId: userId,
        email,
        name: name || undefined,
        avatarUrl: clerkUser.imageUrl || undefined,
      });

      console.log(`User ${userId} synchronized successfully to MongoDB.`);
    }

    // 3. Return user profile details
    return res.status(200).json({
      success: true,
      data: dbUser,
    });
  } catch (error) {
    console.error("Error in getOrSyncProfile controller:", error);
    return res.status(500).json({
      success: false,
      error: "Internal Server Error: Failed to synchronize user profile",
    });
  }
};
