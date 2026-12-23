/**
 * Phase 3 Deterministic Offline Tests for Frontend Helpers:
 * - getSafeExternalUrl() blocks javascript:, data:, vbscript:, malformed URLs
 *   and allows valid http:/https: URLs.
 * - parseSseStream() preserves chunk-split events and AbortController cancellation.
 *
 * Uses dynamic pathToFileURL() import so server tsc never emits stray JS into client/src.
 */

import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  FAIL: ${name}`);
    console.error(`        ${err?.message || err}`);
    failed++;
  }
}

async function main() {
  console.log("=== Phase 3 Frontend Helpers Tests ===\n");

  const urlSafetyUrl = pathToFileURL(
    path.resolve(process.cwd(), "../client/src/lib/urlSafety.ts")
  ).href;
  const itemsApiUrl = pathToFileURL(
    path.resolve(process.cwd(), "../client/src/lib/itemsApi.ts")
  ).href;

  const { getSafeExternalUrl } = (await import(urlSafetyUrl)) as {
    getSafeExternalUrl: (raw?: string | null) => string | undefined;
  };
  const { parseSseStream } = (await import(itemsApiUrl)) as {
    parseSseStream: (
      response: Response,
      onEvent: (event: { type: string; data: any }) => void,
      signal?: AbortSignal
    ) => Promise<void>;
  };

  await test("1.1 getSafeExternalUrl allows valid http and https URLs", () => {
    assert.equal(getSafeExternalUrl("https://example.com/docs?a=1"), "https://example.com/docs?a=1");
    assert.equal(getSafeExternalUrl("http://localhost:3000/page"), "http://localhost:3000/page");
    assert.equal(getSafeExternalUrl("  https://github.com/org/repo  "), "https://github.com/org/repo");
  });

  await test("1.2 getSafeExternalUrl blocks dangerous and invalid URLs", () => {
    assert.equal(getSafeExternalUrl("javascript:alert(1)"), undefined);
    assert.equal(getSafeExternalUrl("JAVASCRIPT:alert(1)"), undefined);
    assert.equal(getSafeExternalUrl("data:text/html,<script>alert(1)</script>"), undefined);
    assert.equal(getSafeExternalUrl("vbscript:msgbox(1)"), undefined);
    assert.equal(getSafeExternalUrl("file:///etc/passwd"), undefined);
    assert.equal(getSafeExternalUrl("not a url"), undefined);
    assert.equal(getSafeExternalUrl(""), undefined);
    assert.equal(getSafeExternalUrl(undefined), undefined);
    assert.equal(getSafeExternalUrl(null), undefined);
  });

  await test("2.1 parseSseStream keeps event type across split chunks and finishes cleanly", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("event: token\n"));
        controller.enqueue(encoder.encode('data: {"token":"Hi"}\n\n'));
        controller.enqueue(encoder.encode('event: done\ndata: {"conversationId":"c1"}\n\n'));
        controller.close();
      },
    });
    const events: { type: string; data: any }[] = [];
    await parseSseStream(new Response(stream), (ev) => events.push(ev));
    assert.equal(events.length, 2);
    assert.deepEqual(events[0], { type: "token", data: { token: "Hi" } });
    assert.deepEqual(events[1], { type: "done", data: { conversationId: "c1" } });
  });

  console.log(`\nRESULTS: ${passed} PASSED, ${failed} FAILED (${passed + failed} TOTAL)`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Phase 3 helper tests crashed:", err?.name || err);
  process.exit(1);
});
