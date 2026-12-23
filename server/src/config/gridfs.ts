import mongoose from "mongoose";
import { Readable } from "node:stream";
import { AIError } from "../utils/aiError.js";

export const GRIDFS_BUCKET_NAME = process.env.GRIDFS_BUCKET_NAME?.trim() || "pdf_files";
export const GRIDFS_KEY_PREFIX = "gridfs:";

const MB = 1024 * 1024;
export const DEFAULT_GRIDFS_MAX_FILE_BYTES = 5 * MB;
export const DEFAULT_GRIDFS_USER_QUOTA_BYTES = 25 * MB;
export const DEFAULT_GRIDFS_APP_BUDGET_BYTES = 100 * MB;

function parsePositiveEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getGridFsLimits() {
  return {
    maxFileBytes: parsePositiveEnvInt("GRIDFS_MAX_FILE_BYTES", DEFAULT_GRIDFS_MAX_FILE_BYTES),
    userQuotaBytes: parsePositiveEnvInt("GRIDFS_USER_QUOTA_BYTES", DEFAULT_GRIDFS_USER_QUOTA_BYTES),
    appBudgetBytes: parsePositiveEnvInt("GRIDFS_APP_BUDGET_BYTES", DEFAULT_GRIDFS_APP_BUDGET_BYTES),
  };
}

export function isGridFsKey(storageKey?: string | null): boolean {
  return typeof storageKey === "string" && storageKey.startsWith(GRIDFS_KEY_PREFIX);
}

export function parseGridFsId(storageKey: string): mongoose.Types.ObjectId {
  if (!isGridFsKey(storageKey)) {
    throw new AIError("VALIDATION_ERROR", "Invalid GridFS storage key.", { statusCode: 400 });
  }
  const rawId = storageKey.slice(GRIDFS_KEY_PREFIX.length);
  if (!mongoose.Types.ObjectId.isValid(rawId)) {
    throw new AIError("VALIDATION_ERROR", "Invalid GridFS file ID.", { statusCode: 400 });
  }
  return new mongoose.Types.ObjectId(rawId);
}

type GridFsBucketFactory = (db: mongoose.mongo.Db, bucketName: string) => mongoose.mongo.GridFSBucket;
let testBucketFactory: GridFsBucketFactory | null = null;

/**
 * Allows isolated unit tests to inject an in-memory GridFSBucket without connecting to MongoDB.
 */
export function setGridFsBucketFactoryForTesting(factory: GridFsBucketFactory | null): void {
  testBucketFactory = factory;
}

function getBucket(dbOverride?: mongoose.mongo.Db): mongoose.mongo.GridFSBucket {
  const db = dbOverride ?? mongoose.connection.db;
  if (!db) {
    throw new AIError("DATABASE_ERROR", "Database connection unavailable for GridFS storage.", {
      statusCode: 503,
      retryable: true,
    });
  }
  if (testBucketFactory) {
    return testBucketFactory(db, GRIDFS_BUCKET_NAME);
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: GRIDFS_BUCKET_NAME });
}

function getFilesCollection(dbOverride?: mongoose.mongo.Db) {
  const db = dbOverride ?? mongoose.connection.db;
  if (!db) {
    throw new AIError("DATABASE_ERROR", "Database connection unavailable for GridFS storage.", {
      statusCode: 503,
      retryable: true,
    });
  }
  return db.collection(`${GRIDFS_BUCKET_NAME}.files`);
}

// Per-process FIFO mutex to serialize quota check + GridFS upload against concurrent requests
let quotaTail: Promise<void> = Promise.resolve();

function runQuotaExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = quotaTail.then(fn, fn);
  quotaTail = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getGridFsUsage(
  userId?: string,
  dbOverride?: mongoose.mongo.Db
): Promise<{ userBytes: number; appBytes: number }> {
  const filesCol = getFilesCollection(dbOverride);
  const [appAgg, userAgg] = await Promise.all([
    filesCol
      .aggregate([{ $group: { _id: null, total: { $sum: "$length" } } }])
      .toArray(),
    userId
      ? filesCol
          .aggregate([
            { $match: { "metadata.userId": userId } },
            { $group: { _id: null, total: { $sum: "$length" } } },
          ])
          .toArray()
      : Promise.resolve([]),
  ]);

  return {
    appBytes: Number(appAgg[0]?.total || 0),
    userBytes: Number(userAgg[0]?.total || 0),
  };
}

export interface GridFsUploadParams {
  userId: string;
  fileName: string;
  buffer: Buffer;
  contentType?: string;
  dbOverride?: mongoose.mongo.Db;
}

/**
 * Uploads a PDF buffer into MongoDB GridFS enforcing:
 * - max single file size (default 5 MB)
 * - per-user quota (default 25 MB)
 * - total app storage budget (default 100 MB)
 * - serialized quota check + post-write overshoot rollback for concurrent uploads
 */
export async function uploadToGridFs(
  params: GridFsUploadParams
): Promise<{ storageKey: string; fileId: string; bytes: number }> {
  const { userId, fileName, buffer, contentType = "application/pdf", dbOverride } = params;
  const limits = getGridFsLimits();
  const size = buffer.byteLength;

  if (!userId || !userId.trim()) {
    throw new AIError("AUTH_ERROR", "Authenticated user is required for file storage.", {
      statusCode: 401,
    });
  }
  if (size <= 0) {
    throw new AIError("VALIDATION_ERROR", "Uploaded PDF file is empty.", { statusCode: 400 });
  }
  if (size > limits.maxFileBytes) {
    const maxMb = (limits.maxFileBytes / MB).toFixed(0);
    throw new AIError(
      "VALIDATION_ERROR",
      `PDF exceeds the ${maxMb} MB storage limit for this deployment.`,
      { statusCode: 413 }
    );
  }

  return await runQuotaExclusive(async () => {
    const usageBefore = await getGridFsUsage(userId, dbOverride);
    if (usageBefore.userBytes + size > limits.userQuotaBytes) {
      const quotaMb = (limits.userQuotaBytes / MB).toFixed(0);
      throw new AIError(
        "VALIDATION_ERROR",
        `Per-user PDF storage quota exceeded (${quotaMb} MB max). Delete old PDFs to upload new ones.`,
        { statusCode: 413 }
      );
    }
    if (usageBefore.appBytes + size > limits.appBudgetBytes) {
      const budgetMb = (limits.appBudgetBytes / MB).toFixed(0);
      throw new AIError(
        "PROVIDER_UNAVAILABLE",
        `Application storage budget reached (${budgetMb} MB max). Please delete unused PDFs first.`,
        { statusCode: 507 }
      );
    }

    const bucket = getBucket(dbOverride);
    const uploadStream = bucket.openUploadStream(fileName, {
      metadata: {
        userId,
        contentType,
        uploadedAt: new Date().toISOString(),
      },
    });

    const fileId = uploadStream.id as mongoose.Types.ObjectId;

    try {
      await new Promise<void>((resolve, reject) => {
        uploadStream.once("finish", () => resolve());
        uploadStream.once("error", (err) => reject(err));
        Readable.from(buffer).pipe(uploadStream);
      });
    } catch (uploadErr) {
      // Best-effort cleanup of any partial GridFS chunks
      await bucket.delete(fileId).catch(() => {});
      throw uploadErr;
    }

    // Post-write re-check protects against cross-instance concurrent upload overshoot
    const usageAfter = await getGridFsUsage(userId, dbOverride);
    if (usageAfter.userBytes > limits.userQuotaBytes || usageAfter.appBytes > limits.appBudgetBytes) {
      await bucket.delete(fileId).catch(() => {});
      throw new AIError(
        "VALIDATION_ERROR",
        "Concurrent upload exceeded storage quota. Please retry after freeing space.",
        { statusCode: 413 }
      );
    }

    return {
      storageKey: `${GRIDFS_KEY_PREFIX}${fileId.toString()}`,
      fileId: fileId.toString(),
      bytes: size,
    };
  });
}

async function assertGridFsOwnership(
  fileId: mongoose.Types.ObjectId,
  expectedUserId?: string,
  dbOverride?: mongoose.mongo.Db
) {
  const filesCol = getFilesCollection(dbOverride);
  const fileDoc: any = await filesCol.findOne({ _id: fileId });
  if (!fileDoc) {
    throw new AIError("VALIDATION_ERROR", "File not found in GridFS storage.", { statusCode: 404 });
  }
  if (expectedUserId && fileDoc?.metadata?.userId !== expectedUserId) {
    throw new AIError("AUTH_ERROR", "Forbidden: file belongs to another user.", { statusCode: 403 });
  }
  return fileDoc;
}

export async function getStreamFromGridFs(
  storageKey: string,
  expectedUserId?: string,
  dbOverride?: mongoose.mongo.Db
): Promise<{ stream: Readable; contentType: string; contentLength?: number; fileName?: string }> {
  const fileId = parseGridFsId(storageKey);
  const fileDoc = await assertGridFsOwnership(fileId, expectedUserId, dbOverride);
  const bucket = getBucket(dbOverride);
  const stream = bucket.openDownloadStream(fileId) as unknown as Readable;
  return {
    stream,
    contentType: fileDoc?.metadata?.contentType || "application/pdf",
    contentLength: typeof fileDoc?.length === "number" ? fileDoc.length : undefined,
    fileName: fileDoc?.filename,
  };
}

export async function getBufferFromGridFs(
  storageKey: string,
  expectedUserId?: string,
  dbOverride?: mongoose.mongo.Db
): Promise<Buffer> {
  const { stream } = await getStreamFromGridFs(storageKey, expectedUserId, dbOverride);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function deleteFromGridFs(
  storageKey: string,
  expectedUserId?: string,
  dbOverride?: mongoose.mongo.Db
): Promise<boolean> {
  const fileId = parseGridFsId(storageKey);
  const filesCol = getFilesCollection(dbOverride);
  const fileDoc: any = await filesCol.findOne({ _id: fileId });
  if (!fileDoc) {
    return false;
  }
  if (expectedUserId && fileDoc?.metadata?.userId !== expectedUserId) {
    throw new AIError("AUTH_ERROR", "Forbidden: cannot delete another user's file.", { statusCode: 403 });
  }
  const bucket = getBucket(dbOverride);
  await bucket.delete(fileId);
  return true;
}
