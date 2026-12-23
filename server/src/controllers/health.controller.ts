import type { Request, Response } from "express";
import mongoose from "mongoose";
import { getRedisConnectionState } from "../queue/queue.js";

export type DependencyStatus = "connected" | "connecting" | "disconnected" | "unconfigured";

export interface HealthDependencyProbes {
  getMongoStatus: () => DependencyStatus;
  getRedisStatus: () => DependencyStatus;
}

function defaultMongoStatus(): DependencyStatus {
  switch (mongoose.connection.readyState) {
    case 1:
      return "connected";
    case 2:
      return "connecting";
    default:
      return "disconnected";
  }
}

export const defaultHealthProbes: HealthDependencyProbes = {
  getMongoStatus: defaultMongoStatus,
  getRedisStatus: getRedisConnectionState,
};

/**
 * Liveness handler: GET /api/health/live
 * Reports whether the HTTP process is running (no external dependency checks).
 */
export const getLiveness = (_req: Request, res: Response) => {
  return res.status(200).json({
    status: "alive",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
};

/**
 * Readiness & dependency health handler factory: GET /api/health
 * - Public, no Clerk auth required.
 * - Never calls paid AI/embedding APIs.
 * - Never exposes connection strings, credentials, hostnames, or stack traces.
 */
export function createHealthHandler(probes: HealthDependencyProbes = defaultHealthProbes) {
  return (_req: Request, res: Response) => {
    const mongodb = probes.getMongoStatus();
    const redis = probes.getRedisStatus();

    const isMongoReady = mongodb === "connected";
    const isRedisReady = redis === "connected";
    const isReady = isMongoReady && isRedisReady;

    return res.status(isReady ? 200 : 503).json({
      status: isReady ? "ok" : "degraded",
      live: true,
      ready: isReady,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies: {
        mongodb,
        redis,
      },
    });
  };
}

export const getHealth = createHealthHandler();
