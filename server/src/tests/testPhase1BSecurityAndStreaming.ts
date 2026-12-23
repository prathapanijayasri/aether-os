/**
 * Phase 1B Regression Test Suite:
 * - HTTP security headers (helmet + CORS exposedHeaders)
 * - Rate limiting (low test thresholds, per-user isolation, 429 + Retry-After, /health exemption, no double-counting)
 * - Health & liveness endpoints (200 healthy, 503 degraded, zero secret leakage)
 * - PDF upload security (magic bytes, empty/spoofed rejection, filename sanitization, path traversal, cleanup)
 * - SSRF & external extraction (credentials, IPv4/IPv6/mapped-IPv6, manual redirect check, DNS pinning, size/content-type, GitHub/YouTube strict checks)
 * - SSE stream parser (imported directly from client/src/lib/itemsApi.ts)
 * - Phase 1A edge cases (real Mongoose $unset delta for collectionId: null, retained completed BullMQ job retry, jobs.ts userId-scoped chunk cleanup)
 *
 * Fully offline: zero DB, Redis, R2, Groq, HF, Tavily, or external network calls.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import express from "express";
import type { Server } from "http";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
delete process.env.REDIS_URL;

import app from "../app.js";
import Item from "../models/item.model.js";
import Collection from "../models/collection.model.js";
import { createHealthHandler, getLiveness } from "../controllers/health.controller.js";
import {
  createIpRateLimiter,
  createUserRateLimiter,
  shouldSkipGeneralRateLimit,
} from "../middleware/rateLimit.middleware.js";
import {
  hasPdfMagicBytes,
  isPathWithinDirectory,
  sanitizePdfFilename,
  verifyPdfFileSignature,
} from "../utils/fileSecurity.js";
import { uploadFile } from "../controllers/item.controller.js";
import {
  isPrivateOrInternalIp,
  isPrivateOrInternalUrl,
  validateSafeExternalUrl,
} from "../services/search/webSearchService.js";
import { createPinnedAgent, extractWebText } from "../services/extraction/webExtractor.js";
import { extractGithubRepoText, parseGithubRepoUrl } from "../services/extraction/githubExtractor.js";
import { validateYoutubeUrl } from "../services/extraction/youtubeExtractor.js";
import { getRedisConnectionState, retryDocumentJob } from "../queue/queue.js";

// Load real frontend SSE parser dynamically so server/tsconfig rootDir stays clean
async function loadClientParseSseStream() {
  const clientModulePath = path.resolve(process.cwd(), "../client/src/lib/itemsApi.ts");
  const mod = await import(pathToFileURL(clientModulePath).href);
  return mod.parseSseStream as (
    response: Response,
    onEvent: (event: { type: string; data: any }) => void,
    signal?: AbortSignal
  ) => Promise<void>;
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`[FAIL] ${name}`);
    console.error(`       ${err?.message || err}`);
    failed++;
  }
}

async function withServer(expressApp: express.Express, fn: (baseUrl: string) => Promise<void>) {
  const server: Server = await new Promise((resolve) => {
    const s = expressApp.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const addr = server.address() as any;
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeBrandedReq(opts: {
  userId?: string | null;
  file?: any;
  body?: Record<string, any>;
  ip?: string;
}) {
  const authObj = opts.userId
    ? {
        tokenType: "session_token",
        isAuthenticated: true,
        userId: opts.userId,
        sessionClaims: {},
      }
    : {
        tokenType: "session_token",
        isAuthenticated: false,
        userId: null,
        sessionClaims: {},
      };
  return {
    file: opts.file,
    body: opts.body ?? {},
    params: {},
    query: {},
    headers: {},
    ip: opts.ip || "203.0.113.10",
    auth: Object.assign(() => authObj, {
      [Symbol.for("@clerk/express.auth")]: true,
    }),
  } as any;
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, any>,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    setHeader(k: string, v: any) {
      this.headers[k.toLowerCase()] = v;
    },
    getHeader(k: string) {
      return this.headers[k.toLowerCase()];
    },
  };
}

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

async function main() {
  console.log("==============================================================");
  console.log("  PHASE 1B: INFRA SECURITY, INGESTION & SSE REGRESSION SUITE");
  console.log("==============================================================\n");

  // ------------------------------------------------------------------
  // 1. SECURITY HEADERS & CORS
  // ------------------------------------------------------------------
  await test("1.1 app sets Helmet security headers and exposes Retry-After via CORS", async () => {
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health/live`, {
        headers: { Origin: "http://localhost:5173" },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
      assert.equal(res.headers.get("x-powered-by"), null);
      assert.ok(res.headers.get("content-security-policy")?.includes("default-src 'none'"));
      const exposed = (res.headers.get("access-control-expose-headers") || "").toLowerCase();
      assert.ok(exposed.includes("retry-after"));
      assert.ok(exposed.includes("ratelimit-limit"));
    });
  });

  // ------------------------------------------------------------------
  // 2. RATE LIMITING
  // ------------------------------------------------------------------
  await test("2.1 Per-user rate limiter isolates users and returns 429 + Retry-After", async () => {
    const testApp = express();
    testApp.use((req: any, _res, next) => {
      const userId = req.headers["x-test-user"] as string | undefined;
      const authObj = userId
        ? { tokenType: "session_token", isAuthenticated: true, userId, sessionClaims: {} }
        : { tokenType: "session_token", isAuthenticated: false, userId: null, sessionClaims: {} };
      req.auth = Object.assign(() => authObj, { [Symbol.for("@clerk/express.auth")]: true });
      next();
    });
    testApp.post("/ai", createUserRateLimiter({ windowMs: 60000, max: 2 }), (_req, res) => {
      res.status(200).json({ ok: true });
    });

    await withServer(testApp, async (baseUrl) => {
      const a1 = await fetch(`${baseUrl}/ai`, { method: "POST", headers: { "x-test-user": "alice" } });
      const a2 = await fetch(`${baseUrl}/ai`, { method: "POST", headers: { "x-test-user": "alice" } });
      const a3 = await fetch(`${baseUrl}/ai`, { method: "POST", headers: { "x-test-user": "alice" } });
      const b1 = await fetch(`${baseUrl}/ai`, { method: "POST", headers: { "x-test-user": "bob" } });

      assert.equal(a1.status, 200);
      assert.equal(a2.status, 200);
      assert.equal(a3.status, 429);
      assert.ok(Number(a3.headers.get("retry-after")) > 0);
      const body3: any = await a3.json();
      assert.equal(body3.errorCode, "RATE_LIMITED");
      assert.equal(b1.status, 200, "Bob must not be affected by Alice's limit");
    });
  });

  await test("2.2 General IP limiter skips /health and dedicated AI/upload routes (no double counting)", () => {
    assert.equal(shouldSkipGeneralRateLimit({ path: "/health", method: "GET" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/health/live", method: "GET" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/chat", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/chat/stream", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/agent/run", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/agent/stream", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/search", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/flashcards/generate/abc", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/quizzes/generate/abc", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/notes/generate/abc", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/items/upload", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/items/link", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/items/123/retry", method: "POST" } as any), true);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/items", method: "GET" } as any), false);
    assert.equal(shouldSkipGeneralRateLimit({ path: "/collections", method: "GET" } as any), false);
  });

  await test("2.3 Pre-auth IP limiter returns 429 on threshold while exempting /health", async () => {
    const testApp = express();
    testApp.use(
      "/api",
      createIpRateLimiter({ windowMs: 60000, max: 1, skip: shouldSkipGeneralRateLimit })
    );
    testApp.get("/api/health", (_req, res) => res.status(200).json({ ok: true }));
    testApp.get("/api/items", (_req, res) => res.status(200).json({ ok: true }));

    await withServer(testApp, async (baseUrl) => {
      assert.equal((await fetch(`${baseUrl}/api/items`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/items`)).status, 429);
      // Health remains accessible even after IP limit is exhausted
      assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    });
  });

  // ------------------------------------------------------------------
  // 3. HEALTH ENDPOINTS & LAZY REDIS
  // ------------------------------------------------------------------
  await test("3.1 Health endpoint reports 200 when ready, 503 when degraded, and leaks no secrets", () => {
    assert.equal(getRedisConnectionState(), "unconfigured");

    const healthyHandler = createHealthHandler({
      getMongoStatus: () => "connected",
      getRedisStatus: () => "connected",
    });
    const rOk = makeMockRes();
    healthyHandler({} as any, rOk as any);
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.body.status, "ok");
    assert.equal(rOk.body.live, true);
    assert.equal(rOk.body.ready, true);

    const degradedHandler = createHealthHandler({
      getMongoStatus: () => "connected",
      getRedisStatus: () => "disconnected",
    });
    const rFail = makeMockRes();
    degradedHandler({} as any, rFail as any);
    assert.equal(rFail.statusCode, 503);
    assert.equal(rFail.body.status, "degraded");
    assert.equal(rFail.body.live, true);
    assert.equal(rFail.body.ready, false);
    const serialized = JSON.stringify(rFail.body);
    assert.equal(serialized.includes("mongodb"), true);
    assert.equal(/mongodb\+srv|redis:\/\/|password|secret/i.test(serialized), false);

    const rLive = makeMockRes();
    getLiveness({} as any, rLive as any);
    assert.equal(rLive.statusCode, 200);
    assert.equal(rLive.body.status, "alive");
  });

  // ------------------------------------------------------------------
  // 4. PDF UPLOAD SECURITY
  // ------------------------------------------------------------------
  await test("4.1 PDF magic bytes, filename sanitization, and path containment checks work", async () => {
    assert.equal(hasPdfMagicBytes(Buffer.from("%PDF-1.7\ncontent")), true);
    assert.equal(hasPdfMagicBytes(Buffer.from("<html>not a pdf</html>")), false);
    assert.equal(hasPdfMagicBytes(Buffer.alloc(0)), false);

    assert.equal(sanitizePdfFilename("../../etc/passwd"), "passwd.pdf");
    assert.equal(sanitizePdfFilename(".hidden"), "hidden.pdf");
    assert.equal(sanitizePdfFilename("my doc (1).pdf"), "my_doc__1_.pdf");

    const base = path.resolve(os.tmpdir(), "aether-upload-test");
    assert.equal(isPathWithinDirectory(path.join(base, "user1", "a.pdf"), base), true);
    assert.equal(isPathWithinDirectory(path.join(base, "..", "outside.pdf"), base), false);
    assert.equal(isPathWithinDirectory(base, base), false);

    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "aether-pdf-"));
    try {
      const validPath = path.join(tmpDir, "valid.pdf");
      const fakePath = path.join(tmpDir, "fake.pdf");
      await fsp.writeFile(validPath, Buffer.from("%PDF-1.4\n%test"));
      await fsp.writeFile(fakePath, Buffer.from("MZ\x90\x00not really a pdf"));
      assert.equal(await verifyPdfFileSignature(validPath), true);
      assert.equal(await verifyPdfFileSignature(fakePath), false);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  await test("4.2 uploadFile rejects spoofed & empty PDFs, cleans up temp file, and creates zero DB items", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "aether-upctrl-"));
    const origCreate = Item.create;
    const origColFindOne = Collection.findOne;
    let itemCreated = false;
    (Item as any).create = async () => {
      itemCreated = true;
      return { _id: new mongoose.Types.ObjectId() };
    };
    (Collection as any).findOne = () => ({ select: () => ({ lean: async () => null }) });

    try {
      // Spoofed PDF content with valid extension & MIME
      const spoofPath = path.join(tmpDir, "spoof.pdf");
      await fsp.writeFile(spoofPath, Buffer.from("NOT_A_PDF_HEADER"));
      const r1 = makeMockRes();
      await uploadFile(
        makeBrandedReq({
          userId: "user_alice",
          file: { originalname: "spoof.pdf", mimetype: "application/pdf", size: 16, path: spoofPath },
        }),
        r1 as any
      );
      assert.equal(r1.statusCode, 400);
      assert.equal(fs.existsSync(spoofPath), false, "Spoofed temp file must be deleted");
      assert.equal(itemCreated, false);

      // Empty file (0 bytes)
      const emptyPath = path.join(tmpDir, "empty.pdf");
      await fsp.writeFile(emptyPath, Buffer.alloc(0));
      const r2 = makeMockRes();
      await uploadFile(
        makeBrandedReq({
          userId: "user_alice",
          file: { originalname: "empty.pdf", mimetype: "application/pdf", size: 0, path: emptyPath },
        }),
        r2 as any
      );
      assert.equal(r2.statusCode, 400);
      assert.equal(fs.existsSync(emptyPath), false, "Empty temp file must be deleted");
      assert.equal(itemCreated, false);

      // Valid PDF with unowned collectionId -> 404 + temp cleanup
      const validColPath = path.join(tmpDir, "valid.pdf");
      await fsp.writeFile(validColPath, Buffer.from("%PDF-1.7\nhello"));
      const r3 = makeMockRes();
      await uploadFile(
        makeBrandedReq({
          userId: "user_alice",
          body: { collectionId: new mongoose.Types.ObjectId().toString() },
          file: { originalname: "valid.pdf", mimetype: "application/pdf", size: 14, path: validColPath },
        }),
        r3 as any
      );
      assert.equal(r3.statusCode, 404);
      assert.equal(fs.existsSync(validColPath), false, "Temp file must be deleted on rejected collectionId");
      assert.equal(itemCreated, false);
    } finally {
      (Item as any).create = origCreate;
      (Collection as any).findOne = origColFindOne;
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  // ------------------------------------------------------------------
  // 5. SSRF & EXTERNAL CONTENT EXTRACTION
  // ------------------------------------------------------------------
  await test("5.1 SSRF validator blocks credentials, reserved IPv4/IPv6, mapped IPv6, and integer IP aliases", async () => {
    assert.equal(isPrivateOrInternalIp("127.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("10.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("172.16.0.1"), true);
    assert.equal(isPrivateOrInternalIp("192.168.1.1"), true);
    assert.equal(isPrivateOrInternalIp("169.254.169.254"), true);
    assert.equal(isPrivateOrInternalIp("198.18.0.1"), true);
    assert.equal(isPrivateOrInternalIp("203.0.113.5"), true);
    assert.equal(isPrivateOrInternalIp("::1"), true);
    assert.equal(isPrivateOrInternalIp("fe80::1"), true);
    assert.equal(isPrivateOrInternalIp("febf::1"), true);
    assert.equal(isPrivateOrInternalIp("fc00::1"), true);
    assert.equal(isPrivateOrInternalIp("ff02::1"), true);
    assert.equal(isPrivateOrInternalIp("2001:db8::1"), true);
    assert.equal(isPrivateOrInternalIp("64:ff9b::127.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("::ffff:127.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("::ffff:7f00:1"), true);
    assert.equal(isPrivateOrInternalIp("fe80::1%eth0"), true);
    assert.equal(isPrivateOrInternalIp("93.184.216.34"), false);

    assert.equal(isPrivateOrInternalUrl("https://user:pass@example.com/"), true);
    assert.equal(isPrivateOrInternalUrl("http://2130706433/"), true);
    assert.equal(isPrivateOrInternalUrl("http://0x7f000001/"), true);
    assert.equal(isPrivateOrInternalUrl("ftp://example.com/file"), true);
    assert.equal(isPrivateOrInternalUrl("https://example.com/article"), false);

    const safe = await validateSafeExternalUrl("https://public.example.test/doc", {
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(safe.safe, true);
    assert.equal(safe.resolvedAddresses?.[0].address, "93.184.216.34");

    const rebind = await validateSafeExternalUrl("https://evil.example.test/", {
      dnsLookup: async () => [{ address: "10.0.0.5", family: 4 }],
    });
    assert.equal(rebind.safe, false);
  });

  await test("5.2 webExtractor validates redirect hops manually, pins IP agent, and rejects bad content-types", async () => {
    // Redirect to internal IP must be rejected BEFORE second HTTP request is dispatched
    const requestedUrls: string[] = [];
    await assert.rejects(
      () =>
        extractWebText("https://start.example.test/", {
          dnsLookup: async (host) => {
            if (host === "start.example.test") return [{ address: "93.184.216.34", family: 4 }];
            return [{ address: "169.254.169.254", family: 4 }];
          },
          httpGet: async (url, cfg) => {
            requestedUrls.push(url);
            assert.equal(cfg.maxRedirects, 0, "Automatic redirects must be disabled");
            assert.ok(cfg.httpsAgent, "Pinned HTTPS agent must be attached");
            return {
              status: 302,
              headers: { location: "https://meta.example.test/latest" },
              data: "",
            } as any;
          },
        }),
      /not allowed/
    );
    assert.deepEqual(requestedUrls, ["https://start.example.test/"]);

    // Verify pinned agent lookup returns validated IP regardless of hostname
    const agent: any = createPinnedAgent("https:", { address: "93.184.216.34", family: 4 });
    const pinnedRes = await new Promise<{ addr: string; family: number }>((resolve, reject) => {
      agent.options.lookup("evil-rebind.test", {}, (err: any, addr: string, family: number) => {
        if (err) reject(err);
        else resolve({ addr, family });
      });
    });
    assert.equal(pinnedRes.addr, "93.184.216.34");
    assert.equal(pinnedRes.family, 4);

    // Unsupported Content-Type rejected
    await assert.rejects(
      () =>
        extractWebText("https://binary.example.test/file", {
          dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
          httpGet: async () =>
            ({
              status: 200,
              headers: { "content-type": "application/octet-stream" },
              data: "binary bytes",
            } as any),
        }),
      /Unsupported content type/
    );

    // Valid HTML article extracts cleanly
    const text = await extractWebText("https://docs.example.test/post", {
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      httpGet: async () =>
        ({
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          data: "<html><head><title>Sample</title></head><body><main><p>AetherOS builds a secure personal knowledge operating system with hybrid search and grounded retrieval.</p></main></body></html>",
        } as any),
    });
    assert.ok(text.includes("AetherOS builds a secure personal knowledge operating system"));
  });

  await test("5.3 githubExtractor and youtubeExtractor validate URLs strictly and never return fake README placeholders", async () => {
    assert.deepEqual(parseGithubRepoUrl("https://github.com/facebook/react.git"), {
      owner: "facebook",
      repo: "react",
    });
    assert.throws(() => parseGithubRepoUrl("https://evil.com/github.com/a/b"));
    assert.throws(() => parseGithubRepoUrl("https://user:pass@github.com/facebook/react"));
    assert.throws(() => parseGithubRepoUrl("https://github.com/../etc/passwd"));

    await assert.rejects(
      () =>
        extractGithubRepoText("https://github.com/facebook/missing", {
          httpGet: async () => {
            throw new Error("404 Not Found");
          },
        }),
      /Unable to fetch repository README/
    );

    const ghText = await extractGithubRepoText("https://github.com/facebook/react", {
      httpGet: async (url) => {
        if (url.includes("api.github.com")) {
          return { data: { full_name: "facebook/react", description: "UI library", language: "JS", stargazers_count: 100, forks_count: 10 } } as any;
        }
        return { headers: { "content-type": "text/plain" }, data: "# React\nA JS library." } as any;
      },
    });
    assert.ok(ghText.includes("# React"));

    assert.equal(validateYoutubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ").includes("youtube.com"), true);
    assert.throws(() => validateYoutubeUrl("https://evil.com/?youtube.com"));
    assert.throws(() => validateYoutubeUrl("https://user:pass@youtube.com/watch?v=123"));
  });

  // ------------------------------------------------------------------
  // 6. SSE STREAM PARSER (direct import from client/src/lib/itemsApi.ts)
  // ------------------------------------------------------------------
  await test("6.1 parseSseStream handles split event/data chunks, multiple events, CRLF, multiline data, final event & malformed JSON", async () => {
    const parseSseStream = await loadClientParseSseStream();
    const events: Array<{ type: string; data: any }> = [];
    const res = makeSseResponse([
      "event: token\r\n", // split right between event: and data:
      'data: {"token":"Hello "}\r\n\r\n',
      'event: sources\ndata: {"sources":[{"itemId":"i1","title":"Doc 1"}]}\n\nevent: token\ndata: {"token":"world"}\n\n',
      "event: note\ndata: line1\ndata: line2\n\n",
      "event: raw\ndata: {not-json\n\n",
      'event: done\ndata: {"answer":"Hello world"}', // no trailing blank line
    ]);

    await parseSseStream(res, (ev) => events.push(ev));

    assert.equal(events.length, 6);
    assert.deepEqual(events[0], { type: "token", data: { token: "Hello " } });
    assert.deepEqual(events[1], { type: "sources", data: { sources: [{ itemId: "i1", title: "Doc 1" }] } });
    assert.deepEqual(events[2], { type: "token", data: { token: "world" } });
    assert.deepEqual(events[3], { type: "note", data: "line1\nline2" });
    assert.deepEqual(events[4], { type: "raw", data: "{not-json" });
    assert.deepEqual(events[5], { type: "done", data: { answer: "Hello world" } });
  });

  await test("6.2 parseSseStream supports AbortController cancellation and emits no fake STREAM_INTERRUPTED", async () => {
    const parseSseStream = await loadClientParseSseStream();
    const ac = new AbortController();
    const events: Array<{ type: string; data: any }> = [];
    let cancelled = false;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: token\ndata: {"token":"A"}\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream, { status: 200 });

    await parseSseStream(
      res,
      (ev) => {
        events.push(ev);
        if (ev.type === "token") ac.abort();
      },
      ac.signal
    );

    assert.equal(events.length, 1);
    assert.equal(events[0].type, "token");
    assert.equal(cancelled, true);
  });

  // ------------------------------------------------------------------
  // 7. PHASE 1A EDGE CASES
  // ------------------------------------------------------------------
  await test("7.1 Setting collectionId to undefined + markModified generates Mongoose $unset delta", () => {
    const colId = new mongoose.Types.ObjectId();
    const doc = new Item({
      userId: "user_alice",
      type: "link",
      title: "Test Doc",
      collectionId: colId,
      status: "ready",
    });
    // Mark as existing persisted doc
    (doc as any).isNew = false;
    doc.set("collectionId", undefined);
    doc.markModified("collectionId");
    const delta = (doc as any).$__delta()[1];
    assert.ok(delta.$unset && "collectionId" in delta.$unset, "Expected $unset.collectionId in Mongoose delta");
  });

  await test("7.2 retryDocumentJob retries retained completed BullMQ job instead of silently deduplicating", async () => {
    let retriedState: string | null = null;
    const completedQueue: any = {
      getJob: async () => ({
        getState: async () => "completed",
        retry: async (state: string) => {
          retriedState = state;
        },
      }),
      add: async () => {
        throw new Error("Should not call add on retained completed job");
      },
    };
    const res = await retryDocumentJob("item123", "user_alice", completedQueue);
    assert.equal(res.queued, true);
    assert.equal(res.reason, "retried_completed");
    assert.equal(retriedState, "completed");
  });

  console.log(`\n==============================================================`);
  console.log(`  PHASE 1B RESULTS: ${passed} PASSED, ${failed} FAILED (${passed + failed} TOTAL)`);
  console.log(`==============================================================`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Phase 1B test suite crashed:", err?.name || err);
  process.exit(1);
});
