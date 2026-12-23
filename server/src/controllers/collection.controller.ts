import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import Collection from "../models/collection.model.js";
import Item from "../models/item.model.js";
import { logActivity } from "../services/activityLogger.js";
import { getRouteParam, isValidObjectId } from "../utils/validation.js";

// GET /api/collections
export const listCollections = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const collections = await Collection.find({ userId }).sort({ createdAt: -1 }).lean();

    // Attach item count to each collection
    const collectionIds = collections.map((c) => c._id);
    const itemCounts = await Item.aggregate([
      { $match: { userId, collectionId: { $in: collectionIds } } },
      { $group: { _id: "$collectionId", count: { $sum: 1 } } },
    ]);

    const countMap = new Map(itemCounts.map((ic) => [ic._id.toString(), ic.count]));

    const result = collections.map((col) => ({
      ...col,
      itemCount: countMap.get(col._id.toString()) || 0,
    }));

    return res.status(200).json({ success: true, data: result });
  } catch (err: any) {
    console.error("listCollections error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch collections" });
  }
};

// POST /api/collections
export const createCollection = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const { name, description, color, icon } = req.body ?? {};
  if (!name || typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ success: false, error: "Collection name is required" });
  }
  const cleanName = name.trim();
  if (cleanName.length > 100) {
    return res.status(400).json({ success: false, error: "Collection name must be at most 100 characters" });
  }
  if (description !== undefined && (typeof description !== "string" || description.trim().length > 500)) {
    return res.status(400).json({ success: false, error: "Collection description must be a string up to 500 characters" });
  }
  if (color !== undefined && (typeof color !== "string" || !/^#[0-9a-fA-F]{3,8}$/.test(color.trim()))) {
    return res.status(400).json({ success: false, error: "Invalid collection color format" });
  }
  if (icon !== undefined && (typeof icon !== "string" || icon.trim().length > 50)) {
    return res.status(400).json({ success: false, error: "Invalid collection icon" });
  }

  try {
    const collection = await Collection.create({
      userId,
      name: cleanName,
      description: typeof description === "string" ? description.trim() : undefined,
      color: typeof color === "string" ? color.trim() : "#8B5CF6",
      icon: typeof icon === "string" && icon.trim() ? icon.trim() : "Folder",
    });

    await logActivity(userId, "collection_created", `Created collection "${collection.name}"`);

    return res.status(201).json({ success: true, data: collection });
  } catch (err: any) {
    console.error("createCollection error:", err);
    return res.status(500).json({ success: false, error: "Failed to create collection" });
  }
};

// DELETE /api/collections/:id
export const deleteCollection = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const collectionId = getRouteParam(req.params.id);
  if (!isValidObjectId(collectionId)) {
    return res.status(400).json({ success: false, error: "Invalid collection ID" });
  }

  try {
    const collection = await Collection.findOne({ _id: collectionId, userId });
    if (!collection) return res.status(404).json({ success: false, error: "Collection not found" });

    // Unassign collection strictly from items owned by the authenticated user
    await Item.updateMany(
      { userId, collectionId: collection._id },
      { $unset: { collectionId: 1 } }
    );
    await collection.deleteOne();

    return res.status(200).json({ success: true, message: "Collection deleted" });
  } catch (err: any) {
    console.error("deleteCollection error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete collection" });
  }
};
