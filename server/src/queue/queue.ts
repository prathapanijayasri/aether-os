import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { createRedisConnection } from "../config/redis.js";

export const QUEUE_NAME = process.env.QUEUE_NAME?.trim() || "document-processing";

let queueConnection: Redis | null = null;
let queueInstance: Queue | null = null;

/**
 * Allows isolated unit tests to inject a mock Queue without opening Redis sockets.
 */
export function setDocumentQueueForTesting(mockQueue: Queue | null): void {
  queueInstance = mockQueue;
}

/**
 * Lazily initializes the BullMQ queue and Redis connection so importing
 * application modules for isolated tests never connects to Redis or throws
 * when REDIS_URL is absent.
 */
export function getDocumentQueue(): Queue {
  if (!queueInstance) {
    if (!process.env.REDIS_URL) {
      throw new Error("REDIS_URL is not defined in environment variables");
    }
    queueConnection = createRedisConnection();
    queueInstance = new Queue(QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: true,
        removeOnFail: false,
      },
    });
  }
  return queueInstance;
}

/**
 * Backward-compatible proxy reference to the lazily initialized queue.
 */
export const documentQueue = new Proxy({} as Queue, {
  get(_target, prop) {
    const q = getDocumentQueue() as any;
    const value = q[prop];
    return typeof value === "function" ? value.bind(q) : value;
  },
});

/**
 * Reports safe Redis connection state for GET /api/health without revealing
 * connection strings or opening new sockets during health probes.
 */
export function getRedisConnectionState(): "connected" | "connecting" | "disconnected" | "unconfigured" {
  if (!process.env.REDIS_URL) {
    return "unconfigured";
  }
  if (!queueConnection) {
    return "disconnected";
  }
  switch (queueConnection.status) {
    case "ready":
      return "connected";
    case "connecting":
    case "reconnecting":
    case "connect":
      return "connecting";
    default:
      return "disconnected";
  }
}

export async function closeDocumentQueue(): Promise<void> {
  if (queueInstance) {
    await queueInstance.close();
    queueInstance = null;
  }
  if (queueConnection) {
    queueConnection.disconnect();
    queueConnection = null;
  }
}

const DEFAULT_ENQUEUE_TIMEOUT_MS = Number.parseInt(process.env.QUEUE_ENQUEUE_TIMEOUT_MS || "10000", 10) || 10000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { code: "QUEUE_TIMEOUT" }));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const addDocumentJob = async (
  itemId: any,
  userId: string,
  timeoutMs: number = DEFAULT_ENQUEUE_TIMEOUT_MS
) => {
  const itemIdStr = String(itemId);
  console.log(`[Queue] Adding job for itemId: ${itemIdStr}`);
  return await withTimeout(
    getDocumentQueue().add(
      "process-document",
      { itemId: itemIdStr, userId },
      { jobId: itemIdStr } // Use itemId as the unique jobId to prevent duplicate processing
    ),
    timeoutMs,
    "Queue enqueue"
  );
};

export type RetryJobResult = {
  queued: boolean;
  reason: "enqueued" | "retried_failed" | "retried_completed" | "already_active";
  jobId: string;
};

const ACTIVE_JOB_STATES = new Set([
  "active",
  "waiting",
  "delayed",
  "prioritized",
  "waiting-children",
]);

/**
 * Safely retries a failed (or retained completed) document processing job without
 * creating duplicate active jobs. Works with BullMQ v5 where `removeOnFail: false`
 * keeps the failed job under `jobId = itemId`.
 */
export const retryDocumentJob = async (
  itemId: string,
  userId: string,
  queue?: Pick<Queue, "getJob" | "add">
): Promise<RetryJobResult> => {
  const targetQueue = queue ?? getDocumentQueue();
  const itemIdStr = String(itemId);
  const existingJob = await targetQueue.getJob(itemIdStr);

  if (existingJob) {
    const state = await existingJob.getState();

    if (ACTIVE_JOB_STATES.has(state)) {
      return { queued: false, reason: "already_active", jobId: itemIdStr };
    }

    if (state === "failed") {
      await existingJob.retry("failed", {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      });
      return { queued: true, reason: "retried_failed", jobId: itemIdStr };
    }

    if (state === "completed") {
      await existingJob.retry("completed", {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      });
      return { queued: true, reason: "retried_completed", jobId: itemIdStr };
    }
  }

  // No existing job — add fresh job with deterministic ID
  await targetQueue.add(
    "process-document",
    { itemId: itemIdStr, userId },
    { jobId: itemIdStr }
  );
  return { queued: true, reason: "enqueued", jobId: itemIdStr };
};
