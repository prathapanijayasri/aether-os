import { Redis } from "ioredis";
import dotenv from "dotenv";

dotenv.config();

export const getRedisUrl = (): string => {
  const rawUrl = process.env.REDIS_URL;
  if (!rawUrl) {
    throw new Error("REDIS_URL is not defined in environment variables");
  }
  
  let url = rawUrl.trim();
  // Strip command line prefixes if present
  if (url.includes("-u ")) {
    url = url.split("-u ")[1].trim();
  }
  
  // Upgrade to rediss:// if tls is specified in the raw URL
  if (rawUrl.includes("--tls") && url.startsWith("redis://")) {
    url = url.replace("redis://", "rediss://");
  }
  
  return url;
};

export const createRedisConnection = (): Redis => {
  const url = getRedisUrl();
  const client = new Redis(url, {
    maxRetriesPerRequest: null,
  });
  client.on("error", (err: any) => {
    console.error("[Redis] Connection error:", err?.code || err?.name || "RedisError");
  });
  return client;
};
