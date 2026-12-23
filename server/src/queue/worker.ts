import { Worker, Job } from "bullmq";
import { createRedisConnection } from "../config/redis.js";
import { QUEUE_NAME } from "./queue.js";
import { processDocumentJob } from "./jobs.js";

let worker: Worker | null = null;

export const initWorker = () => {
  if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is not defined in environment variables");
  }
  const workerConnection = createRedisConnection();

  worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      console.log(`[Worker] Starting processing job ${job.id}: name=${job.name}`);
      return await processDocumentJob(job);
    },
    {
      connection: workerConnection,
      concurrency: 1, // Process one document at a time
    }
  );

  worker.on("completed", (job) => {
    console.log(`[Worker] Job ${job.id} completed successfully`);
  });

  worker.on("failed", (job, err) => {
    console.error(`[Worker] Job ${job?.id} failed with error:`, err);
  });

  console.log(`[Worker] Worker successfully bootstrapped and listening on queue "${QUEUE_NAME}"`);
  return worker;
};

export const getWorker = () => worker;
