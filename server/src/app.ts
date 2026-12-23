import cors from "cors";
import express from "express";
import helmet from "helmet";
import { clerkMiddleware } from "@clerk/express";
import { getHealth, getLiveness } from "./controllers/health.controller.js";
import { generalApiLimiter } from "./middleware/rateLimit.middleware.js";
import userRouter from "./routes/user.routes.js";
import itemRouter from "./routes/item.routes.js";
import searchRouter from "./routes/search.routes.js";
import chatRouter from "./routes/chat.routes.js";
import collectionRouter from "./routes/collection.routes.js";
import flashcardRouter from "./routes/flashcard.routes.js";
import quizRouter from "./routes/quiz.routes.js";
import noteRouter from "./routes/note.routes.js";
import analyticsRouter from "./routes/analytics.routes.js";
import activityRouter from "./routes/activity.routes.js";
import agentRouter from "./routes/agent.routes.js";
import graphRouter from "./routes/graph.routes.js";
import memoryRouter from "./routes/memory.routes.js";
import adminRouter from "./routes/admin.routes.js";

const app = express();

// Configure trust proxy only when an explicit positive hop count is provided
// (never blindly set `trust proxy` to `true`).
const trustProxyRaw = process.env.TRUST_PROXY_HOPS;
if (trustProxyRaw && /^\d+$/.test(trustProxyRaw.trim())) {
  const hops = Number.parseInt(trustProxyRaw.trim(), 10);
  if (hops > 0 && hops <= 10) {
    app.set("trust proxy", hops);
  }
}

// HTTP Security Headers tailored for a cross-origin JSON/SSE/PDF-blob API
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "no-referrer" },
    frameguard: { action: "deny" },
    hsts: {
      maxAge: 15552000, // 180 days
      includeSubDomains: true,
    },
  })
);

const allowedOrigins = (process.env.CLIENT_URL ?? "http://localhost:5173")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser / server-to-server requests with no Origin header
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, "");
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(Object.assign(new Error("Origin not allowed by CORS"), { status: 403 }));
    },
    credentials: true,
    exposedHeaders: ["Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
  })
);
app.use(express.json());

// Public health & liveness endpoints (exempt from auth and normal rate limits)
app.get("/", (_req, res) => {
  res.json({
    name: "AI Personal Knowledge OS API",
    status: "ok",
    phase: 3,
  });
});
app.get("/api/health/live", getLiveness);
app.get("/api/health", getHealth);

// Global Clerk middleware parses authorization headers/cookies
app.use(clerkMiddleware());

// Pre-auth IP-based general API limiter (skips /health and routes with stricter per-user limiters)
app.use("/api", generalApiLimiter);

// API Routes
app.use("/api", userRouter);
app.use("/api/items", itemRouter);
app.use("/api/search", searchRouter);
app.use("/api/chat", chatRouter);
app.use("/api/collections", collectionRouter);
app.use("/api/flashcards", flashcardRouter);
app.use("/api/quizzes", quizRouter);
app.use("/api/notes", noteRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/activity", activityRouter);
app.use("/api/agent", agentRouter);
app.use("/api/graph", graphRouter);
app.use("/api/knowledge-graph", graphRouter);
app.use("/api/memory", memoryRouter);
app.use("/api/admin", adminRouter);

function classifySafeErrorCode(err: any): string {
  const rawCode = typeof err?.code === "string" ? err.code : typeof err?.reason === "string" ? err.reason : "";
  if (/^[A-Z][A-Z0-9_]{1,63}$/.test(rawCode)) {
    return rawCode;
  }
  const msg = typeof err?.message === "string" ? err.message.toLowerCase() : "";
  if (msg.includes("publishable key is missing")) return "CLERK_PUBLISHABLE_KEY_MISSING";
  if (msg.includes("missing clerk secret key")) return "CLERK_SECRET_KEY_MISSING";
  if (msg.includes("publishable key not valid")) return "CLERK_PUBLISHABLE_KEY_INVALID";
  if (msg.includes("missing domain and proxyurl")) return "CLERK_SATELLITE_CONFIG_MISSING";
  if (msg.includes("invalid signinurl")) return "CLERK_SIGNIN_URL_INVALID";
  if (msg.includes("unexpected handshake without redirect")) return "CLERK_HANDSHAKE_FAILED";
  if (msg.includes("origin not allowed by cors")) return "CORS_ORIGIN_DENIED";
  return "UNCLASSIFIED";
}

const KNOWN_API_PREFIXES = new Set([
  "items",
  "search",
  "chat",
  "collections",
  "flashcards",
  "quizzes",
  "notes",
  "analytics",
  "activity",
  "agent",
  "graph",
  "knowledge-graph",
  "memory",
  "admin",
  "health",
]);

function getSafeLogPath(req: express.Request): string {
  // Prefer Express's matched route template (contains no raw user values)
  if (typeof req.route?.path === "string") {
    return `${req.baseUrl || ""}${req.route.path}`.slice(0, 120);
  }
  // For unmatched/pre-routing errors, emit only a coarse allowlisted prefix (never raw path segments)
  const cleanPath = String(req.path || "/").split("?")[0];
  if (cleanPath === "/") return "/";
  const parts = cleanPath.split("/").filter(Boolean);
  if (parts[0] === "api") {
    const resource = parts[1]?.toLowerCase();
    if (resource && KNOWN_API_PREFIXES.has(resource)) {
      return parts.length > 2 ? `/api/${resource}/*` : `/api/${resource}`;
    }
    return "/api/*";
  }
  return "/(unmatched)";
}

// Global Express error handling middleware
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = typeof err?.status === "number" ? err.status : typeof err?.statusCode === "number" ? err.statusCode : 500;
  const safeName = typeof err?.name === "string" && /^[A-Za-z0-9_]{1,64}$/.test(err.name) ? err.name : "Error";
  const safeCode = classifySafeErrorCode(err);
  // Log only sanitized diagnostics (never tokens, secrets, headers, query strings, raw messages, or arbitrary URL paths)
  console.error("Global express error:", {
    name: safeName,
    code: safeCode,
    method: req.method,
    path: getSafeLogPath(req),
    status,
  });
  // Never expose raw internal 5xx error details to clients
  const message =
    status >= 400 && status < 500 && typeof err?.message === "string"
      ? err.message
      : "Internal Server Error";
  return res.status(status).json({
    success: false,
    error: message,
  });
});

export default app;
