import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { unlink, readFile } from "fs/promises";
import { existsSync, createReadStream } from "fs";
import path from "path";
import Item from "../models/item.model.js";
import Collection from "../models/collection.model.js";
import Chunk from "../models/Chunk.js";
import FlashcardSet from "../models/flashcard.model.js";
import Quiz from "../models/quiz.model.js";
import Note from "../models/note.model.js";
import { addDocumentJob, retryDocumentJob } from "../queue/queue.js";
import { logActivity } from "../services/activityLogger.js";
import { validateSafeExternalUrl } from "../services/search/webSearchService.js";
import {
  hasR2Credentials,
  uploadToR2,
  getStreamFromR2,
  deleteFromR2,
  validateStorageConfig,
} from "../config/r2.js";
import {
  isGridFsKey,
  uploadToGridFs,
  getStreamFromGridFs,
  deleteFromGridFs,
  getGridFsLimits,
} from "../config/gridfs.js";
import {
  getRouteParam,
  isValidObjectId,
  MAX_ITEM_TITLE_LENGTH,
  MAX_URL_LENGTH,
  validateItemTags,
} from "../utils/validation.js";
import {
  isPathWithinDirectory,
  sanitizePdfFilename,
  verifyPdfFileSignature,
} from "../utils/fileSecurity.js";
import { scopedQueryCache } from "../services/agent/performance/performanceTelemetry.js";

const UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");

function getAuthUser(req: Request): string | undefined {
  try {
    const auth = getAuth(req);
    return auth?.userId || (req as any).auth?.userId;
  } catch {
    return (req as any).auth?.userId;
  }
}

type ResolvedCollection =
  | { ok: true; value: string | null | undefined }
  | { ok: false; status: number; error: string };

/**
 * Verifies an optional collectionId belongs to the authenticated user.
 * - `undefined` => leave unchanged
 * - `null` or `""` => explicitly unassign
 * - invalid ObjectId / non-string => 400
 * - nonexistent or owned by another user => 404 (no cross-user existence leak)
 */
async function resolveOwnedCollectionId(
  userId: string,
  rawCollectionId: unknown
): Promise<ResolvedCollection> {
  if (rawCollectionId === undefined) {
    return { ok: true, value: undefined };
  }
  if (rawCollectionId === null || rawCollectionId === "") {
    return { ok: true, value: null };
  }
  if (!isValidObjectId(rawCollectionId)) {
    return { ok: false, status: 400, error: "Invalid collection ID" };
  }
  const owned = await Collection.findOne({ _id: rawCollectionId, userId }).select("_id").lean();
  if (!owned) {
    return { ok: false, status: 404, error: "Collection not found" };
  }
  return { ok: true, value: rawCollectionId };
}

function isExactOrSubdomain(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
}

// ─── POST /api/items/link ─────────────────────────────────────────────────────
export const saveLink = async (req: Request, res: Response) => {
  const userId = getAuthUser(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const { url, title, collectionId } = (req.body ?? {}) as {
    url?: unknown;
    title?: unknown;
    collectionId?: unknown;
  };

  if (!url || typeof url !== "string" || !url.trim()) {
    return res.status(400).json({ success: false, error: "url is required" });
  }
  const cleanUrl = url.trim();
  if (cleanUrl.length > MAX_URL_LENGTH) {
    return res.status(400).json({ success: false, error: `url must be at most ${MAX_URL_LENGTH} characters` });
  }

  if (title !== undefined && (typeof title !== "string" || title.trim().length > MAX_ITEM_TITLE_LENGTH)) {
    return res.status(400).json({
      success: false,
      error: `title must be a string up to ${MAX_ITEM_TITLE_LENGTH} characters`,
    });
  }

  // Strict SSRF and URL validation (fail-closed, sanitized client message)
  const validation = await validateSafeExternalUrl(cleanUrl);
  if (!validation.safe) {
    return res.status(400).json({ success: false, error: "The provided URL is not allowed." });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    return res.status(400).json({ success: false, error: "The provided URL is not allowed." });
  }

  try {
    const resolvedCollection = await resolveOwnedCollectionId(userId, collectionId);
    if (!resolvedCollection.ok) {
      return res.status(resolvedCollection.status).json({ success: false, error: resolvedCollection.error });
    }

    const itemTitle = (typeof title === "string" && title.trim()) || parsedUrl.hostname;
    const isYoutube =
      isExactOrSubdomain(parsedUrl.hostname, "youtube.com") ||
      isExactOrSubdomain(parsedUrl.hostname, "youtu.be");
    const isGithub = isExactOrSubdomain(parsedUrl.hostname, "github.com");
    const itemType = isGithub ? "github" : isYoutube ? "youtube" : "link";

    const item = await Item.create({
      userId,
      type: itemType,
      title: itemTitle,
      originalUrl: cleanUrl,
      collectionId: resolvedCollection.value ? resolvedCollection.value : undefined,
      status: "pending",
    });

    // Queue background processing; mark item failed if queueing throws so it is not stuck pending
    try {
      await addDocumentJob(item._id as string, userId);
    } catch (queueErr) {
      console.error("saveLink enqueue error:", (queueErr as any)?.name || "QueueError");
      item.status = "failed";
      item.errorMessage = "Failed to enqueue document processing. Please retry.";
      await item.save().catch(() => {});
      return res.status(503).json({
        success: false,
        error: "Document was saved but processing could not be queued. Please retry.",
        data: item,
      });
    }

    await logActivity(userId, "document_uploaded", `Saved ${itemType}: "${itemTitle}"`, item._id as string);

    return res.status(201).json({ success: true, data: item });
  } catch (err) {
    console.error("saveLink error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to save link" });
  }
};

// ─── POST /api/items/upload ───────────────────────────────────────────────────
export const uploadFile = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  if (!req.file) {
    return res.status(400).json({ success: false, error: "No file provided" });
  }

  const { originalname, size, path: filePath } = req.file;
  const cleanupLocalTemp = async () => {
    try {
      if (existsSync(filePath)) {
        await unlink(filePath);
      }
    } catch (deleteErr) {
      console.error("Local upload cleanup warning:", (deleteErr as any)?.name || "CleanupError");
    }
  };

  const storageConfig = validateStorageConfig();
  if (!storageConfig.ready) {
    await cleanupLocalTemp();
    return res.status(500).json({ success: false, error: storageConfig.error || "Storage not configured." });
  }

  // Reject empty or spoofed PDF uploads via file signature (%PDF-) BEFORE persistence/queueing
  if (!size || size <= 0) {
    await cleanupLocalTemp();
    return res.status(400).json({ success: false, error: "Uploaded PDF file is empty." });
  }
  try {
    const validSignature = await verifyPdfFileSignature(filePath);
    if (!validSignature) {
      await cleanupLocalTemp();
      return res.status(400).json({ success: false, error: "Invalid PDF file signature." });
    }
  } catch {
    await cleanupLocalTemp();
    return res.status(400).json({ success: false, error: "Unable to validate uploaded PDF file." });
  }

  const safeOriginalName = sanitizePdfFilename(originalname);

  const rawTitle = req.body?.title;
  if (rawTitle !== undefined && (typeof rawTitle !== "string" || rawTitle.trim().length > MAX_ITEM_TITLE_LENGTH)) {
    await cleanupLocalTemp();
    return res.status(400).json({
      success: false,
      error: `title must be a string up to ${MAX_ITEM_TITLE_LENGTH} characters`,
    });
  }
  const title = (typeof rawTitle === "string" && rawTitle.trim()) || safeOriginalName.slice(0, MAX_ITEM_TITLE_LENGTH);

  let resolvedCollection: ResolvedCollection;
  try {
    resolvedCollection = await resolveOwnedCollectionId(userId, req.body?.collectionId);
  } catch (err) {
    await cleanupLocalTemp();
    console.error("uploadFile collection lookup error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to validate collection" });
  }
  if (!resolvedCollection.ok) {
    await cleanupLocalTemp();
    return res.status(resolvedCollection.status).json({ success: false, error: resolvedCollection.error });
  }

  let storageKey = path.relative(process.cwd(), filePath).replace(/\\/g, "/");
  let uploadedToR2 = false;
  let uploadedToGridFs = false;
  const uploadStartedAt = Date.now();

  if (storageConfig.mode === "gridfs") {
    const limits = getGridFsLimits();
    if (size > limits.maxFileBytes) {
      await cleanupLocalTemp();
      return res.status(413).json({
        success: false,
        error: `PDF exceeds the ${(limits.maxFileBytes / (1024 * 1024)).toFixed(0)} MB limit for this deployment.`,
      });
    }
    try {
      const gStart = Date.now();
      const fileBuffer = await readFile(filePath);
      const result = await uploadToGridFs({
        userId,
        fileName: safeOriginalName,
        buffer: fileBuffer,
        contentType: "application/pdf",
      });
      storageKey = result.storageKey;
      uploadedToGridFs = true;
      await cleanupLocalTemp();
      console.log(`[Upload] Stored PDF in GridFS (${size} bytes) in ${Date.now() - gStart}ms`);
    } catch (gridErr: any) {
      await cleanupLocalTemp();
      const status = typeof gridErr?.statusCode === "number" ? gridErr.statusCode : 503;
      console.error("[Upload] GridFS upload failed:", gridErr?.name || "StorageError", `status=${status}`);
      return res.status(status).json({
        success: false,
        error:
          status === 413 || status === 507 || status === 400
            ? gridErr?.message || "PDF storage limit exceeded."
            : "Failed to store PDF in persistent storage.",
      });
    }
  } else if (storageConfig.mode === "r2" && hasR2Credentials()) {
    try {
      const r2Start = Date.now();
      const fileBuffer = await readFile(filePath);
      const r2Key = `uploads/${userId}/${Date.now()}-${safeOriginalName}`;
      await uploadToR2(r2Key, fileBuffer, "application/pdf");
      storageKey = r2Key;
      uploadedToR2 = true;
      await cleanupLocalTemp();
      console.log(`[Upload] Stored PDF in R2 (${size} bytes) in ${Date.now() - r2Start}ms`);
    } catch (r2Err) {
      console.error("[Upload] R2 upload failed:", (r2Err as any)?.name || "StorageError");
      if (process.env.NODE_ENV === "production") {
        await cleanupLocalTemp();
        return res.status(503).json({ success: false, error: "Failed to upload file to cloud storage." });
      }
    }
  } else {
    if (process.env.NODE_ENV === "production") {
      await cleanupLocalTemp();
      return res.status(500).json({ success: false, error: "Persistent storage is required in production." });
    }
    console.log(`[Upload] Storing PDF locally (${size} bytes; dev mode)`);
  }

  try {
    const dbStart = Date.now();
    const item = await Item.create({
      userId,
      type: "pdf",
      title,
      storageKey,
      fileName: safeOriginalName,
      fileSize: size,
      mimeType: "application/pdf",
      collectionId: resolvedCollection.value ? resolvedCollection.value : undefined,
      status: "pending",
    });
    console.log(`[Upload] Item created (${item._id}) in ${Date.now() - dbStart}ms`);

    // Queue background processing; mark failed if queueing throws or times out
    try {
      const queueStart = Date.now();
      await addDocumentJob(item._id as string, userId);
      console.log(`[Upload] Job enqueued (${item._id}) in ${Date.now() - queueStart}ms (total ${Date.now() - uploadStartedAt}ms)`);
    } catch (queueErr) {
      const isTimeout = (queueErr as any)?.code === "QUEUE_TIMEOUT";
      console.error(`[Upload] Enqueue ${isTimeout ? "timed out" : "error"}:`, (queueErr as any)?.code || (queueErr as any)?.name || "QueueError");
      item.status = "failed";
      item.errorMessage = isTimeout
        ? "Processing queue timed out. Please retry once Redis is available."
        : "Failed to enqueue document processing. Please retry.";
      await item.save().catch(() => {});
      return res.status(503).json({
        success: false,
        error: "File was saved, but processing could not be queued. Click Retry on the document instead of re-uploading.",
        data: item,
      });
    }

    await logActivity(userId, "document_uploaded", `Uploaded document: "${title}"`, item._id as string);

    return res.status(201).json({ success: true, data: item });
  } catch (err) {
    if (uploadedToGridFs) {
      await deleteFromGridFs(storageKey, userId).catch(() => {});
    }
    if (uploadedToR2) {
      await deleteFromR2(storageKey).catch(() => {});
    }
    await cleanupLocalTemp();
    console.error("uploadFile error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to upload file" });
  }
};

// ─── GET /api/items ───────────────────────────────────────────────────────────
export const listItems = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  try {
    const { collectionId, tag } = req.query;
    const query: Record<string, any> = { userId };

    if (collectionId !== undefined) {
      if (typeof collectionId !== "string" || (collectionId.trim() !== "" && !isValidObjectId(collectionId.trim()))) {
        return res.status(400).json({ success: false, error: "Invalid collection ID" });
      }
      if (collectionId.trim()) {
        query.collectionId = collectionId.trim();
      }
    }
    if (tag !== undefined) {
      if (typeof tag !== "string" || tag.trim().length > 50) {
        return res.status(400).json({ success: false, error: "Invalid tag filter" });
      }
      if (tag.trim()) {
        query.tags = tag.trim();
      }
    }

    const items = await Item.find(query).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: items });
  } catch (err) {
    console.error("listItems error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch items" });
  }
};

// ─── GET /api/items/:id ───────────────────────────────────────────────────────
export const getItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ success: false, error: "Item not found" });
    if (item.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    return res.status(200).json({ success: true, data: item });
  } catch (err) {
    console.error("getItem error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch item" });
  }
};

// ─── PATCH /api/items/:id ─────────────────────────────────────────────────────
export const updateItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  const { title, collectionId, tags } = (req.body ?? {}) as {
    title?: unknown;
    collectionId?: unknown;
    tags?: unknown;
  };

  if (title !== undefined) {
    if (typeof title !== "string" || !title.trim() || title.trim().length > MAX_ITEM_TITLE_LENGTH) {
      return res.status(400).json({
        success: false,
        error: `title must be a non-empty string up to ${MAX_ITEM_TITLE_LENGTH} characters`,
      });
    }
  }

  let validatedTags: string[] | undefined;
  if (tags !== undefined) {
    const tagCheck = validateItemTags(tags);
    if (!tagCheck.ok) {
      return res.status(400).json({ success: false, error: tagCheck.error });
    }
    validatedTags = tagCheck.value;
  }

  try {
    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ success: false, error: "Item not found" });
    if (item.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    if (collectionId !== undefined) {
      const resolvedCollection = await resolveOwnedCollectionId(userId, collectionId);
      if (!resolvedCollection.ok) {
        return res.status(resolvedCollection.status).json({ success: false, error: resolvedCollection.error });
      }
      if (resolvedCollection.value) {
        item.collectionId = resolvedCollection.value as any;
      } else {
        item.set("collectionId", undefined);
        item.markModified("collectionId");
      }
    }

    if (typeof title === "string") {
      item.title = title.trim();
    }
    if (validatedTags !== undefined) {
      item.tags = validatedTags;
    }

    await item.save();
    scopedQueryCache.invalidateItem(userId, item._id.toString());
    return res.status(200).json({ success: true, data: item });
  } catch (err) {
    console.error("updateItem error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to update item" });
  }
};

// ─── PATCH /api/items/:id/collection ──────────────────────────────────────────
export const assignCollection = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  const { collectionId } = (req.body ?? {}) as { collectionId?: unknown };

  try {
    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ success: false, error: "Item not found" });
    if (item.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    const resolvedCollection = await resolveOwnedCollectionId(userId, collectionId);
    if (!resolvedCollection.ok) {
      return res.status(resolvedCollection.status).json({ success: false, error: resolvedCollection.error });
    }

    if (resolvedCollection.value) {
      item.collectionId = resolvedCollection.value as any;
    } else {
      item.set("collectionId", undefined);
      item.markModified("collectionId");
    }
    await item.save();

    return res.status(200).json({ success: true, data: item });
  } catch (err) {
    console.error("assignCollection error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to move item" });
  }
};

// ─── DELETE /api/items/:id ────────────────────────────────────────────────────
export const deleteItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ success: false, error: "Item not found" });
    if (item.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    if (item.storageKey) {
      if (isGridFsKey(item.storageKey)) {
        try {
          await deleteFromGridFs(item.storageKey, userId);
        } catch (gridErr) {
          console.error("GridFS file delete warning:", (gridErr as any)?.name || "StorageError");
        }
      } else if (hasR2Credentials()) {
        try {
          await deleteFromR2(item.storageKey);
        } catch (r2Err) {
          console.error("R2 file delete warning:", (r2Err as any)?.name || "StorageError");
        }
      }
      if (!isGridFsKey(item.storageKey)) {
        try {
          const localPath = path.resolve(process.cwd(), item.storageKey);
          if (isPathWithinDirectory(localPath, UPLOAD_ROOT) && existsSync(localPath)) {
            await unlink(localPath);
          }
        } catch (localErr) {
          console.error("Local file delete warning:", (localErr as any)?.name || "DeleteError");
        }
      }
    }

    // Cascade delete associated chunks, flashcards, quizzes, notes, and graph assets (scoped by userId)
    const { cleanupGraphForItem } = await import("../services/knowledgeGraph/graphPersistenceService.js");
    await Promise.all([
      Chunk.deleteMany({ itemId: item._id, userId }),
      FlashcardSet.deleteMany({ itemId: item._id, userId }),
      Quiz.deleteMany({ itemId: item._id, userId }),
      Note.deleteMany({ itemId: item._id, userId }),
      cleanupGraphForItem(userId, item._id.toString()),
    ]);

    await item.deleteOne();
    scopedQueryCache.invalidateItem(userId, item._id.toString());
    return res.status(200).json({ success: true, message: "Item and associated knowledge assets deleted" });
  } catch (err) {
    console.error("deleteItem error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to delete item" });
  }
};

// ─── GET /api/items/:id/file ──────────────────────────────────────────────────
export const getItemFile = async (req: Request, res: Response) => {
  const userId = getAuthUser(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ success: false, error: "Item not found" });
    if (item.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    if (!item.storageKey) {
      return res.status(400).json({ success: false, error: "Item has no file attached" });
    }

    const mimeType = item.type === "pdf" ? "application/pdf" : item.mimeType || "application/pdf";
    const filename = sanitizePdfFilename(item.fileName || `${item.title}.pdf`);

    if (isGridFsKey(item.storageKey)) {
      try {
        const { stream, contentType, contentLength } = await getStreamFromGridFs(item.storageKey, userId);
        res.setHeader("Content-Type", contentType || mimeType);
        if (contentLength) res.setHeader("Content-Length", contentLength);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(filename)}"`);
        stream.on("error", (streamErr) => {
          console.error("GridFS stream error:", (streamErr as any)?.name || "StreamError");
          if (!res.headersSent) res.status(500).json({ success: false, error: "Failed to stream file" });
        });
        return stream.pipe(res);
      } catch (gridErr: any) {
        const status = typeof gridErr?.statusCode === "number" ? gridErr.statusCode : 404;
        return res.status(status).json({
          success: false,
          error: status === 403 ? "Forbidden" : "File not found on storage",
        });
      }
    }

    if (hasR2Credentials()) {
      try {
        const { stream, contentType, contentLength } = await getStreamFromR2(item.storageKey);
        res.setHeader("Content-Type", contentType || mimeType);
        if (contentLength) res.setHeader("Content-Length", contentLength);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(filename)}"`);
        return stream.pipe(res);
      } catch {
        // Fall back to check local disk below
      }
    }

    const filePath = path.resolve(process.cwd(), item.storageKey);
    if (!isPathWithinDirectory(filePath, UPLOAD_ROOT) || !existsSync(filePath)) {
      return res.status(404).json({ success: false, error: "File not found on storage" });
    }

    res.setHeader("Content-Type", mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(filename)}"`);

    const stream = createReadStream(filePath);
    stream.on("error", (streamErr) => {
      console.error("Stream read error:", (streamErr as any)?.name || "StreamError");
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: "Failed to stream file" });
      }
    });

    stream.pipe(res);
  } catch (err) {
    console.error("getItemFile error:", (err as any)?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to fetch file" });
  }
};

// ─── POST /api/items/:id/retry ────────────────────────────────────────────────
export const retryItem = async (req: Request, res: Response) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ success: false, error: "Unauthorized" });

  const id = getRouteParam(req.params.id);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, error: "Invalid item ID" });
  }

  try {
    const existing = await Item.findById(id);
    if (!existing) return res.status(404).json({ success: false, error: "Item not found" });
    if (existing.userId !== userId) return res.status(403).json({ success: false, error: "Forbidden" });

    if (existing.status !== "failed") {
      return res.status(409).json({
        success: false,
        error: "Only failed items can be retried",
      });
    }

    const previousError = existing.errorMessage;
    // Atomic status transition guards against concurrent retry races
    const updatedItem = await Item.findOneAndUpdate(
      { _id: existing._id, userId, status: "failed" },
      { $set: { status: "pending" }, $unset: { errorMessage: 1 } },
      { new: true }
    );

    if (!updatedItem) {
      return res.status(409).json({
        success: false,
        error: "Item is already being retried or is no longer failed",
      });
    }

    try {
      const retryResult = await retryDocumentJob(updatedItem._id.toString(), userId);
      if (!retryResult.queued && retryResult.reason === "already_active") {
        return res.status(200).json({
          success: true,
          message: "Document processing is already queued or active",
          data: updatedItem,
        });
      }
      return res.status(200).json({
        success: true,
        message: "Document processing re-enqueued",
        data: updatedItem,
      });
    } catch (queueErr) {
      // Roll back item status so it is never left permanently pending
      await Item.findOneAndUpdate(
        { _id: updatedItem._id, userId, status: "pending" },
        {
          $set: {
            status: "failed",
            errorMessage: previousError || "Failed to enqueue document retry. Please try again.",
          },
        }
      ).catch(() => {});
      console.error("retryItem queue error:", (queueErr as any)?.name || "QueueError");
      return res.status(503).json({
        success: false,
        error: "Unable to queue retry right now. Please try again.",
      });
    }
  } catch (err: any) {
    console.error("retryItem error:", err?.name || "UnknownError");
    return res.status(500).json({ success: false, error: "Failed to retry document processing" });
  }
};
