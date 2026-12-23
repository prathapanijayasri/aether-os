import type { Request, Response } from "express";
import { rateLimit, ipKeyGenerator, type RateLimitRequestHandler } from "express-rate-limit";
import { getAuth } from "@clerk/express";

/**
 * In-Memory Rate Limiter Notice:
 * These limiters store counters in process memory (default `express-rate-limit` MemoryStore).
 * Limitations:
 * - Counters reset on server restart/redeploy.
 * - Counters are NOT shared across multiple horizontally scaled instances.
 * For multi-instance production deployments, replace the store with a shared Redis store
 * (e.g., `rate-limit-redis` backed by an isolated Redis connection).
 */

export interface LimiterConfig {
  windowMs: number;
  max: number;
  message?: string;
}

function parseEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const RATE_LIMIT_DEFAULTS = {
  windowMs: parseEnvInt("RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000), // 15 minutes
  generalMax: parseEnvInt("RATE_LIMIT_GENERAL_MAX", 300),
  aiWindowMs: parseEnvInt("RATE_LIMIT_AI_WINDOW_MS", 60 * 1000), // 1 minute
  chatMax: parseEnvInt("RATE_LIMIT_CHAT_MAX", 20),
  agentMax: parseEnvInt("RATE_LIMIT_AGENT_MAX", 10),
  searchMax: parseEnvInt("RATE_LIMIT_SEARCH_MAX", 40),
  studyGenMax: parseEnvInt("RATE_LIMIT_STUDY_GEN_MAX", 10),
  uploadMax: parseEnvInt("RATE_LIMIT_UPLOAD_MAX", 15),
  linkMax: parseEnvInt("RATE_LIMIT_LINK_MAX", 25),
  retryMax: parseEnvInt("RATE_LIMIT_RETRY_MAX", 10),
} as const;

function getSafeAuthUserId(req: Request): string | null {
  try {
    const auth = getAuth(req);
    return auth?.userId || null;
  } catch {
    return null;
  }
}

/**
 * Derives a rate-limit key using the authenticated Clerk userId when available,
 * falling back to express-rate-limit's IPv6-safe ipKeyGenerator for unauthenticated traffic.
 */
function userOrIpKeyGenerator(req: Request): string {
  const userId = getSafeAuthUserId(req);
  if (userId) return `user:${userId}`;
  return `ip:${ipKeyGenerator(req.ip || "unknown")}`;
}

function buildRateLimitHandler(customMessage?: string) {
  return (_req: Request, res: Response, _next: unknown, options: { statusCode: number; windowMs: number }) => {
    const existingRetryAfter = res.getHeader("Retry-After");
    let retryAfterSeconds = Math.ceil(options.windowMs / 1000);
    if (typeof existingRetryAfter === "string" || typeof existingRetryAfter === "number") {
      const parsed = Number.parseInt(String(existingRetryAfter), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        retryAfterSeconds = parsed;
      }
    }
    res.setHeader("Retry-After", String(retryAfterSeconds));
    return res.status(options.statusCode || 429).json({
      success: false,
      error: customMessage || "Too many requests. Please slow down and try again shortly.",
      errorCode: "RATE_LIMITED",
      retryAfterSeconds,
    });
  };
}

/**
 * Reusable factory for creating per-user (or IP fallback) rate limiters.
 */
export function createUserRateLimiter(config: LimiterConfig): RateLimitRequestHandler {
  return rateLimit({
    windowMs: config.windowMs,
    limit: config.max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: userOrIpKeyGenerator,
    handler: buildRateLimitHandler(config.message),
  });
}

/**
 * Reusable factory for IP-based rate limiters applied before authentication.
 */
export function createIpRateLimiter(
  config: LimiterConfig & { skip?: (req: Request) => boolean }
): RateLimitRequestHandler {
  return rateLimit({
    windowMs: config.windowMs,
    limit: config.max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: config.skip,
    handler: buildRateLimitHandler(config.message),
  });
}

// Paths handled by dedicated stricter per-user limiters — skipped by the general limiter
// to avoid double-counting the same request.
const DEDICATED_LIMIT_PATTERNS: Array<{ method: string; regex: RegExp }> = [
  { method: "POST", regex: /^\/chat\/?$/ },
  { method: "POST", regex: /^\/chat\/stream\/?$/ },
  { method: "POST", regex: /^\/agent\/run\/?$/ },
  { method: "POST", regex: /^\/agent\/stream\/?$/ },
  { method: "POST", regex: /^\/search\/?$/ },
  { method: "POST", regex: /^\/flashcards\/generate\/[^/]+\/?$/ },
  { method: "POST", regex: /^\/quizzes\/generate\/[^/]+\/?$/ },
  { method: "POST", regex: /^\/notes\/generate\/[^/]+\/?$/ },
  { method: "POST", regex: /^\/items\/upload\/?$/ },
  { method: "POST", regex: /^\/items\/link\/?$/ },
  { method: "POST", regex: /^\/items\/[^/]+\/retry\/?$/ },
];

export function shouldSkipGeneralRateLimit(req: Request): boolean {
  const path = req.path || "";
  if (path === "/health" || path.startsWith("/health/")) return true;
  if (req.method === "OPTIONS") return true;
  return DEDICATED_LIMIT_PATTERNS.some((p) => p.method === req.method && p.regex.test(path));
}

// Pre-auth IP-based general API limiter (excludes /health and dedicated AI/upload routes)
export const generalApiLimiter = createIpRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.windowMs,
  max: RATE_LIMIT_DEFAULTS.generalMax,
  skip: shouldSkipGeneralRateLimit,
  message: "Too many API requests from this IP. Please try again later.",
});

// Dedicated per-user (with IP fallback) limiters for expensive endpoints
export const chatLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.aiWindowMs,
  max: RATE_LIMIT_DEFAULTS.chatMax,
  message: "Chat rate limit exceeded. Please wait before sending another message.",
});

export const agentLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.aiWindowMs,
  max: RATE_LIMIT_DEFAULTS.agentMax,
  message: "Agent execution rate limit exceeded. Please wait before starting another run.",
});

export const searchLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.aiWindowMs,
  max: RATE_LIMIT_DEFAULTS.searchMax,
  message: "Search rate limit exceeded. Please wait before searching again.",
});

export const studyGenerationLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.aiWindowMs,
  max: RATE_LIMIT_DEFAULTS.studyGenMax,
  message: "Study generation rate limit exceeded. Please wait before generating more materials.",
});

export const uploadLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.windowMs,
  max: RATE_LIMIT_DEFAULTS.uploadMax,
  message: "PDF upload rate limit exceeded. Please wait before uploading more files.",
});

export const linkIngestionLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.windowMs,
  max: RATE_LIMIT_DEFAULTS.linkMax,
  message: "Link ingestion rate limit exceeded. Please wait before adding more links.",
});

export const retryLimiter = createUserRateLimiter({
  windowMs: RATE_LIMIT_DEFAULTS.windowMs,
  max: RATE_LIMIT_DEFAULTS.retryMax,
  message: "Retry rate limit exceeded. Please wait before retrying again.",
});
