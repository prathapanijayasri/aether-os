import "dotenv/config";
import type { Server } from "http";
import mongoose from "mongoose";
import app from "./app.js";
import dbConnect from "./config/db.js";
import { initWorker, getWorker } from "./queue/worker.js";
import { closeDocumentQueue, getDocumentQueue } from "./queue/queue.js";

const PORT = Number(process.env.PORT) || 5000;
let server: Server | null = null;
let isShuttingDown = false;

/**
 * Executes a controlled, ordered teardown of all server resources:
 * HTTP server -> BullMQ Worker -> Queue/Redis -> MongoDB -> Exit.
 */
export async function gracefulShutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[Server] Received ${signal}. Starting graceful shutdown...`);

  // Bounded fail-safe timeout to prevent hanging indefinitely
  const forceExitTimeout = setTimeout(() => {
    console.error("[Server] Graceful shutdown timed out after 10s. Forcing exit.");
    if (process.env.NODE_ENV !== "test") {
      process.exit(1);
    }
  }, 10000);
  forceExitTimeout.unref();

  try {
    // 1. Stop accepting new HTTP requests
    if (server) {
      await new Promise<void>((resolve) => {
        server!.close((err) => {
          if (err) console.error("[Server] Error closing HTTP server:", err);
          else console.log("[Server] HTTP server closed.");
          resolve();
        });
      });
    }

    // 2. Close BullMQ worker (drain active job)
    const worker = getWorker();
    if (worker) {
      try {
        await worker.close();
        console.log("[Server] Background worker closed cleanly.");
      } catch (workerErr) {
        console.error("[Server] Error closing background worker:", workerErr);
      }
    }

    // 3. Close BullMQ queue & Redis connection
    try {
      await closeDocumentQueue();
      console.log("[Server] Document queue closed.");
    } catch (queueErr) {
      console.error("[Server] Error closing document queue:", (queueErr as any)?.name || "QueueCloseError");
    }

    // 4. Close MongoDB connection
    try {
      await mongoose.disconnect();
      console.log("[Server] MongoDB connection closed.");
    } catch (dbErr) {
      console.error("[Server] Error closing MongoDB:", dbErr);
    }

    console.log("[Server] Graceful shutdown completed cleanly.");
    clearTimeout(forceExitTimeout);
    if (process.env.NODE_ENV !== "test") {
      process.exit(0);
    }
  } catch (shutdownErr) {
    console.error("[Server] Uncaught error during shutdown:", shutdownErr);
    clearTimeout(forceExitTimeout);
    if (process.env.NODE_ENV !== "test") {
      process.exit(1);
    }
  }
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

if (process.env.NODE_ENV !== "test") {
  dbConnect()
    .then(() => {
      // Eagerly initialize the queue connection so GET /api/health reports Redis state accurately
      getDocumentQueue();
      initWorker();
      server = app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start server:", (err as any)?.name || "StartupError");
      process.exit(1);
    });
}

export default app;

