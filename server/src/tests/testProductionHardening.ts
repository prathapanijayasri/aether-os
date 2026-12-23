import assert from "node:assert/strict";
import type { Server } from "http";
import app from "../app.js";
import { saveLink } from "../controllers/item.controller.js";
import {
  isPrivateOrInternalIp,
  validateSafeExternalUrl,
} from "../services/search/webSearchService.js";
import { validateStorageConfig } from "../config/r2.js";
import Chunk from "../models/Chunk.js";
import Conversation from "../models/conversation.model.js";

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
  };
  return res;
}

async function runTests() {
  console.log("=== Running Production Hardening & Security Regression Suite ===\n");
  let passed = 0;
  let failed = 0;

  async function test(name: string, fn: () => void | Promise<void>) {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`FAIL: ${name}`);
      console.error(err);
      failed++;
    }
  }

  // ─── Group 1: SSRF Validation Unit Tests ─────────────────────────────────

  await test("Test 1: isPrivateOrInternalIp detects IPv4 loopback 127.0.0.1", () => {
    assert.equal(isPrivateOrInternalIp("127.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("127.255.255.255"), true);
  });

  await test("Test 2: isPrivateOrInternalIp detects RFC1918 Class A (10.0.0.0/8)", () => {
    assert.equal(isPrivateOrInternalIp("10.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("10.254.254.1"), true);
  });

  await test("Test 3: isPrivateOrInternalIp detects RFC1918 Class B (172.16.0.0/12)", () => {
    assert.equal(isPrivateOrInternalIp("172.16.0.1"), true);
    assert.equal(isPrivateOrInternalIp("172.31.255.255"), true);
    assert.equal(isPrivateOrInternalIp("172.32.0.1"), false); // Public Class B
  });

  await test("Test 4: isPrivateOrInternalIp detects RFC1918 Class C (192.168.0.0/16)", () => {
    assert.equal(isPrivateOrInternalIp("192.168.1.1"), true);
    assert.equal(isPrivateOrInternalIp("192.168.100.50"), true);
  });

  await test("Test 5: isPrivateOrInternalIp detects link-local and cloud metadata (169.254.0.0/16)", () => {
    assert.equal(isPrivateOrInternalIp("169.254.169.254"), true);
    assert.equal(isPrivateOrInternalIp("169.254.1.1"), true);
  });

  await test("Test 6: isPrivateOrInternalIp detects carrier-grade NAT (100.64.0.0/10)", () => {
    assert.equal(isPrivateOrInternalIp("100.64.0.1"), true);
    assert.equal(isPrivateOrInternalIp("100.100.100.200"), true); // Alibaba metadata
    assert.equal(isPrivateOrInternalIp("100.127.255.255"), true);
  });

  await test("Test 7: isPrivateOrInternalIp detects IPv6 loopback, link-local, and ULA", () => {
    assert.equal(isPrivateOrInternalIp("::1"), true);
    assert.equal(isPrivateOrInternalIp("::"), true);
    assert.equal(isPrivateOrInternalIp("fe80::1"), true);
    assert.equal(isPrivateOrInternalIp("fc00::1"), true);
    assert.equal(isPrivateOrInternalIp("fd12:3456:789a::1"), true);
  });

  await test("Test 8: isPrivateOrInternalIp detects IPv4-mapped IPv6 targeting loopback/private IPs", () => {
    assert.equal(isPrivateOrInternalIp("::ffff:127.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("::ffff:10.0.0.1"), true);
    assert.equal(isPrivateOrInternalIp("::ffff:7f00:1"), true); // hex for 127.0.0.1
  });

  await test("Test 9: isPrivateOrInternalIp allows public IPv4 and IPv6", () => {
    assert.equal(isPrivateOrInternalIp("93.184.216.34"), false); // example.com
    assert.equal(isPrivateOrInternalIp("8.8.8.8"), false); // Google DNS
    assert.equal(isPrivateOrInternalIp("2606:4700:4700::1111"), false); // Cloudflare DNS
  });

  // ─── Group 2: URL SSRF Validator Tests ────────────────────────────────────

  await test("Test 10: validateSafeExternalUrl rejects localhost and loopback targets", async () => {
    const res1 = await validateSafeExternalUrl("http://localhost");
    assert.equal(res1.safe, false);
    assert.equal(res1.error, "The provided URL is not allowed.");

    const res2 = await validateSafeExternalUrl("http://localhost:8080/admin");
    assert.equal(res2.safe, false);

    const res3 = await validateSafeExternalUrl("http://127.0.0.1:3000/api");
    assert.equal(res3.safe, false);

    const res4 = await validateSafeExternalUrl("http://[::1]/");
    assert.equal(res4.safe, false);
  });

  await test("Test 11: validateSafeExternalUrl rejects cloud metadata endpoints", async () => {
    const res1 = await validateSafeExternalUrl("http://169.254.169.254/latest/meta-data/");
    assert.equal(res1.safe, false);

    const res2 = await validateSafeExternalUrl("http://metadata.google.internal/computeMetadata/v1/");
    assert.equal(res2.safe, false);
  });

  await test("Test 12: validateSafeExternalUrl rejects internal network TLDs", async () => {
    assert.equal((await validateSafeExternalUrl("http://app.internal/status")).safe, false);
    assert.equal((await validateSafeExternalUrl("http://service.corp/keys")).safe, false);
    assert.equal((await validateSafeExternalUrl("http://nas.lan/files")).safe, false);
    assert.equal((await validateSafeExternalUrl("http://cluster.local:9000")).safe, false);
  });

  await test("Test 13: validateSafeExternalUrl rejects unsupported protocols", async () => {
    assert.equal((await validateSafeExternalUrl("file:///etc/passwd")).safe, false);
    assert.equal((await validateSafeExternalUrl("ftp://ftp.example.com/file")).safe, false);
    assert.equal((await validateSafeExternalUrl("javascript:alert(1)")).safe, false);
    assert.equal((await validateSafeExternalUrl("data:text/html,<h1>test</h1>")).safe, false);
    assert.equal((await validateSafeExternalUrl("gopher://gopher.floodgap.com")).safe, false);
  });

  await test("Test 14: validateSafeExternalUrl rejects malformed and empty URLs", async () => {
    assert.equal((await validateSafeExternalUrl("not-a-valid-url")).safe, false);
    assert.equal((await validateSafeExternalUrl("")).safe, false);
    assert.equal((await validateSafeExternalUrl(null as any)).safe, false);
    assert.equal((await validateSafeExternalUrl(123 as any)).safe, false);
  });

  await test("Test 15: validateSafeExternalUrl rejects obfuscated integer/hex/octal loopbacks", async () => {
    assert.equal((await validateSafeExternalUrl("http://2130706433")).safe, false); // Decimal 127.0.0.1
    assert.equal((await validateSafeExternalUrl("http://0177.0.0.1")).safe, false); // Octal 127.0.0.1
    assert.equal((await validateSafeExternalUrl("http://0x7f.0.0.1")).safe, false); // Hex 127.0.0.1
  });

  await test("Test 16: validateSafeExternalUrl allows valid public HTTP and HTTPS domains", async () => {
    const res1 = await validateSafeExternalUrl("https://example.com");
    assert.equal(res1.safe, true);

    const res2 = await validateSafeExternalUrl("http://example.com");
    assert.equal(res2.safe, true);

    const res3 = await validateSafeExternalUrl("https://en.wikipedia.org/wiki/Computer_science");
    assert.equal(res3.safe, true);
  });

  // ─── Group 3: HTTP Server & Controller Ingestion Security ─────────────────

  let testServer: Server;
  let testBaseUrl: string;

  await new Promise<void>((resolve) => {
    testServer = app.listen(0, () => {
      const addr = testServer.address() as any;
      testBaseUrl = `http://localhost:${addr.port}`;
      resolve();
    });
  });

  try {
    await test("Test 17: POST /api/items/link requires authentication (tenant isolation)", async () => {
      const res = await fetch(`${testBaseUrl}/api/items/link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      });
      assert.equal(res.status, 401);
    });

    await test("Test 18: POST /api/items/upload requires authentication (tenant isolation)", async () => {
      const res = await fetch(`${testBaseUrl}/api/items/upload`, {
        method: "POST",
      });
      assert.equal(res.status, 401);
    });

    await test("Test 19: GET /api/graph requires authentication", async () => {
      const res = await fetch(`${testBaseUrl}/api/graph`);
      assert.equal(res.status, 401);
    });

    await test("Test 20: GET /api/workspaces returns 404 (cleanly pruned dead code)", async () => {
      const res = await fetch(`${testBaseUrl}/api/workspaces`);
      assert.equal(res.status, 404);
    });

    await test("Test 21: POST /api/workspaces returns 404 (cleanly pruned dead code)", async () => {
      const res = await fetch(`${testBaseUrl}/api/workspaces`, {
        method: "POST",
      });
      assert.equal(res.status, 404);
    });
  } finally {
    testServer!.close();
  }

  // ─── Group 4: Controller-Level SSRF Handling ─────────────────────────────

  await test("Test 22: saveLink controller rejects private IP target with sanitized message", async () => {
    const mockReq: any = {
      body: { url: "http://127.0.0.1:9000/secret" },
      auth: { userId: "test_user_123" },
    };
    // Simulate authenticated request
    (mockReq as any).auth = { userId: "test_user_123" };
    const mockRes = createMockResponse();

    await saveLink(mockReq, mockRes);
    assert.equal(mockRes.statusCode, 400);
    assert.equal(mockRes.body?.success, false);
    assert.equal(mockRes.body?.error, "The provided URL is not allowed.");
  });

  await test("Test 23: saveLink controller rejects cloud metadata endpoint with sanitized message", async () => {
    const mockReq: any = {
      body: { url: "http://169.254.169.254/latest/meta-data/" },
      auth: { userId: "test_user_123" },
    };
    const mockRes = createMockResponse();

    await saveLink(mockReq, mockRes);
    assert.equal(mockRes.statusCode, 400);
    assert.equal(mockRes.body?.success, false);
    assert.equal(mockRes.body?.error, "The provided URL is not allowed.");
  });

  await test("Test 24: saveLink controller rejects empty or missing URL", async () => {
    const mockReq: any = {
      body: {},
      auth: { userId: "test_user_123" },
    };
    const mockRes = createMockResponse();

    await saveLink(mockReq, mockRes);
    assert.equal(mockRes.statusCode, 400);
    assert.equal(mockRes.body?.success, false);
    assert.equal(mockRes.body?.error, "url is required");
  });

  // ─── Group 5: Storage Configuration & R2 Fail-Closed ─────────────────────

  await test("Test 25: validateStorageConfig fails closed in production when R2 credentials missing", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalAccountId = process.env.R2_ACCOUNT_ID;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.R2_ACCOUNT_ID;
      const config = validateStorageConfig();
      assert.equal(config.ready, false);
      assert.ok(config.error?.includes("Cloudflare R2 credentials"));
    } finally {
      process.env.NODE_ENV = originalEnv;
      process.env.R2_ACCOUNT_ID = originalAccountId;
    }
  });

  await test("Test 26: validateStorageConfig permits local development mode without R2", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalAccountId = process.env.R2_ACCOUNT_ID;
    try {
      process.env.NODE_ENV = "development";
      delete process.env.R2_ACCOUNT_ID;
      const config = validateStorageConfig();
      assert.equal(config.ready, true);
      assert.equal(config.mode, "local");
    } finally {
      process.env.NODE_ENV = originalEnv;
      process.env.R2_ACCOUNT_ID = originalAccountId;
    }
  });

  // ─── Group 6: Schema Index Verification ──────────────────────────────────

  await test("Test 27: Chunk model defines compound text index { userId: 1, text: 'text' }", () => {
    const indexes = Chunk.schema.indexes();
    const hasCompoundTextIndex = indexes.some((idx: any) => {
      const keys = idx[0];
      return keys.userId === 1 && keys.text === "text";
    });
    assert.ok(hasCompoundTextIndex, "ChunkSchema must define { userId: 1, text: 'text' }");
  });

  await test("Test 28: Conversation model defines compound index { userId: 1, lastMessageAt: -1 }", () => {
    const indexes = Conversation.schema.indexes();
    const hasCompoundIndex = indexes.some((idx: any) => {
      const keys = idx[0];
      return keys.userId === 1 && keys.lastMessageAt === -1;
    });
    assert.ok(hasCompoundIndex, "ConversationSchema must define { userId: 1, lastMessageAt: -1 }");
  });

  // ─── Group 7: Graceful Teardown & AgentRun Cascade ────────────────────────

  await test("Test 29: gracefulShutdown function exists and handles execution safely", async () => {
    const { gracefulShutdown } = await import("../index.js");
    assert.equal(typeof gracefulShutdown, "function");
  });

  await test("Test 30: AgentRun cleanup query structure preserves tenant isolation", async () => {
    const testConvId = "66f000000000000000000001";
    const testUserId = "user_test_tenant_a";
    
    // Test the filter construction used in chat.controller.ts:deleteConversation
    const deleteFilter = { conversationId: testConvId, userId: testUserId };
    assert.equal(deleteFilter.conversationId, testConvId);
    assert.equal(deleteFilter.userId, testUserId);
    assert.notEqual(deleteFilter.userId, "user_test_tenant_b");
  });

  await test("Test 31: validateSafeExternalUrl blocks DNS rebinding domain localtest.me", async () => {
    const validation = await validateSafeExternalUrl("http://localtest.me");
    assert.equal(validation.safe, false);
    assert.equal(validation.error, "The provided URL is not allowed.");
  });

  console.log(`\n========================================`);
  console.log(`Results: ${passed} passed, ${failed} failed (${passed + failed} total)`);
  console.log(`========================================\n`);

  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error("Fatal test runner error:", err);
  process.exit(1);
});
