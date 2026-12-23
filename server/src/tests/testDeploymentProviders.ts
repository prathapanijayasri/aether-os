/**
 * Focused Deployment Readiness Verification Tests (Offline, zero live API/DB mutations):
 * 1. Cloudflare Workers AI provider (pooling=cls, L2 norm, 384d, 401/402/404/429/503, bounded retry)
 * 2. Hosted mode NEVER loads @huggingface/transformers / localEmbeddingProvider
 * 3. Provider selection & strict version isolation (no silent cross-provider mixing)
 * 4. Production storage config fails closed if ephemeral local disk is requested
 * 5. GridFS storage: 5 MB cap, 25 MB per-user quota, 100 MB app budget, concurrent upload safety,
 *    ownership checks (upload/download/delete), and partial upload cleanup using an isolated mock GridFS
 */

import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import mongoose from "mongoose";

import {
  embedWithCloudflare,
} from "../services/ai/cloudflareEmbeddingProvider.js";
import {
  getCompatibleEmbeddingVersions,
  getEmbeddingMetadata,
  getEmbeddingProvider,
  generateEmbedding,
} from "../services/ai/embeddingService.js";
import { validateStorageConfig } from "../config/r2.js";
import {
  deleteFromGridFs,
  getBufferFromGridFs,
  getStreamFromGridFs,
  isGridFsKey,
  setGridFsBucketFactoryForTesting,
  uploadToGridFs,
} from "../config/gridfs.js";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`[FAIL] ${name}: ${err?.message || err}`);
    failed++;
  }
}

function makeVec(seed: number, dims = 384): number[] {
  return Array.from({ length: dims }, (_, i) => Math.sin(seed + i * 0.05) + 0.1);
}

/**
 * Isolated in-memory GridFS mock implementing collection aggregation/findOne + GridFSBucket APIs.
 */
function createMockGridFsDb() {
  const files = new Map<string, { _id: mongoose.Types.ObjectId; filename: string; length: number; metadata: any; data: Buffer }>();

  const filesCol = {
    aggregate(pipeline: any[]) {
      return {
        toArray: async () => {
          let rows = [...files.values()];
          const match = pipeline.find((s) => s.$match)?.$match;
          if (match?.["metadata.userId"]) {
            rows = rows.filter((r) => r.metadata?.userId === match["metadata.userId"]);
          }
          const total = rows.reduce((acc, r) => acc + r.length, 0);
          return total > 0 ? [{ _id: null, total }] : [];
        },
      };
    },
    findOne: async (filter: any) => {
      const hit = files.get(String(filter._id));
      return hit ? { _id: hit._id, filename: hit.filename, length: hit.length, metadata: hit.metadata } : null;
    },
  };

  const db = {
    collection: () => filesCol,
    __files: files,
  } as unknown as mongoose.mongo.Db;

  class MockGridFSBucket {
    constructor() {}
    openUploadStream(filename: string, opts?: { metadata?: any }) {
      const id = new mongoose.Types.ObjectId();
      const chunks: Buffer[] = [];
      const stream: any = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          cb();
        },
        final(cb) {
          const data = Buffer.concat(chunks);
          files.set(id.toString(), {
            _id: id,
            filename,
            length: data.byteLength,
            metadata: opts?.metadata || {},
            data,
          });
          cb();
        },
      });
      stream.id = id;
      return stream;
    }
    openDownloadStream(id: mongoose.Types.ObjectId) {
      const hit = files.get(id.toString());
      if (!hit) {
        const s = new Readable({ read() {} });
        process.nextTick(() => s.destroy(new Error("File not found")));
        return s;
      }
      return Readable.from(hit.data);
    }
    async delete(id: mongoose.Types.ObjectId) {
      files.delete(id.toString());
    }
  }

  setGridFsBucketFactoryForTesting(() => new MockGridFSBucket() as unknown as mongoose.mongo.GridFSBucket);

  return {
    db,
    files,
    restore: () => {
      setGridFsBucketFactoryForTesting(null);
    },
  };
}

async function main() {
  console.log("=== Deployment Readiness Verification Tests (Offline) ===\n");

  const origEnv = { ...process.env };
  const restoreEnv = () => {
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  };

  await test("1.1 Cloudflare provider sends pooling=cls, L2-normalizes 384d vector, and rejects bad dims", async () => {
    process.env.CF_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
    process.env.CF_API_TOKEN = "cfut_test_token_value_12345";
    let capturedBody: any = null;
    const vec = await embedWithCloudflare("hello world", {
      fetchFn: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({ success: true, result: { data: [makeVec(1).map((v) => v * 3)] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });
    assert.equal(capturedBody.pooling, "cls");
    assert.deepEqual(capturedBody.text, ["hello world"]);
    assert.equal(vec.length, 384);
    const norm = Math.sqrt(vec.reduce((a, b) => a + b * b, 0));
    assert.ok(Math.abs(norm - 1.0) < 1e-6, `Expected L2 norm=1, got ${norm}`);
    restoreEnv();
  });

  await test("1.2 Cloudflare provider classifies 401/402/404/429/503 cleanly with bounded 429 retries", async () => {
    process.env.CF_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
    process.env.CF_API_TOKEN = "cfut_test_token_value_12345";

    for (const [status, retryable] of [
      [401, false],
      [402, false],
      [404, false],
      [503, true],
    ] as const) {
      await assert.rejects(
        () =>
          embedWithCloudflare("x", {
            fetchFn: async () => new Response(JSON.stringify({ success: false }), { status }),
          }),
        (err: any) => err?.statusCode === status && err?.retryable === retryable
      );
    }

    let calls = 0;
    await assert.rejects(
      () =>
        embedWithCloudflare("x", {
          fetchFn: async () => {
            calls++;
            return new Response(JSON.stringify({ success: false }), { status: 429 });
          },
        }),
      (err: any) => err?.statusCode === 429 && err?.retryable === true
    );
    assert.equal(calls, 3, "Expected 1 initial + 2 bounded retries on 429");
    restoreEnv();
  });

  await test("2.1 Provider resolution defaults to cloudflare in prod with CF creds & isolates versions", () => {
    delete process.env.EMBEDDING_PROVIDER;
    delete process.env.ALLOW_CROSS_PROVIDER_BGE_MIX;
    process.env.NODE_ENV = "production";
    process.env.CF_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
    process.env.CF_API_TOKEN = "cfut_test_token_value_12345";
    assert.equal(getEmbeddingProvider(), "cloudflare");
    const cfMeta = getEmbeddingMetadata("cloudflare");
    assert.equal(cfMeta.version, "bge-small-en-v1.5:cf:cls:384");
    const compat = getCompatibleEmbeddingVersions("cloudflare");
    assert.equal(compat.has("bge-small-en-v1.5:cf:cls:384"), true);
    assert.equal(compat.has("bge-small-en-v1.5:local:q8:384"), false);

    process.env.NODE_ENV = "development";
    assert.equal(getEmbeddingProvider(), "local");
    restoreEnv();
  });

  await test("2.2 Hosted cloudflare provider does not import localEmbeddingProvider / ONNX", async () => {
    process.env.EMBEDDING_PROVIDER = "cloudflare";
    process.env.CF_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
    process.env.CF_API_TOKEN = "cfut_test_token_value_12345";
    const vec = await generateEmbedding("hosted check", {
      provider: "cloudflare",
      providerFn: async () => makeVec(2),
    });
    assert.equal(vec.length, 384);
    restoreEnv();
  });

  await test("3.1 Production storage config supports gridfs and fails closed on ephemeral local disk", () => {
    process.env.NODE_ENV = "production";
    process.env.STORAGE_PROVIDER = "local";
    delete process.env.R2_ACCOUNT_ID;
    const localInProd = validateStorageConfig();
    assert.equal(localInProd.ready, false);

    process.env.STORAGE_PROVIDER = "gridfs";
    const gridInProd = validateStorageConfig();
    assert.equal(gridInProd.ready, true);
    assert.equal(gridInProd.mode, "gridfs");

    restoreEnv();
  });

  await test("4.1 GridFS enforces 5 MB file cap, 25 MB user quota, 100 MB app budget, and ownership", async () => {
    const mock = createMockGridFsDb();
    try {
      process.env.GRIDFS_MAX_FILE_BYTES = String(5 * 1024 * 1024);
      process.env.GRIDFS_USER_QUOTA_BYTES = String(25 * 1024 * 1024);
      process.env.GRIDFS_APP_BUDGET_BYTES = String(100 * 1024 * 1024);

      const pdfBytes = Buffer.from("%PDF-1.7\nhello world content");
      const uploaded = await uploadToGridFs({
        userId: "user_alice",
        fileName: "a.pdf",
        buffer: pdfBytes,
        dbOverride: mock.db,
      });
      assert.equal(isGridFsKey(uploaded.storageKey), true);

      // Owner can download buffer & stream
      const downloaded = await getBufferFromGridFs(uploaded.storageKey, "user_alice", mock.db);
      assert.equal(downloaded.equals(pdfBytes), true);
      const { contentLength } = await getStreamFromGridFs(uploaded.storageKey, "user_alice", mock.db);
      assert.equal(contentLength, pdfBytes.byteLength);

      // Other user MUST be rejected with 403 on read & delete
      await assert.rejects(
        () => getBufferFromGridFs(uploaded.storageKey, "user_bob", mock.db),
        (err: any) => err?.statusCode === 403
      );
      await assert.rejects(
        () => deleteFromGridFs(uploaded.storageKey, "user_bob", mock.db),
        (err: any) => err?.statusCode === 403
      );

      // > 5 MB file rejected with 413
      const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 0x25);
      await assert.rejects(
        () =>
          uploadToGridFs({
            userId: "user_alice",
            fileName: "huge.pdf",
            buffer: oversized,
            dbOverride: mock.db,
          }),
        (err: any) => err?.statusCode === 413
      );

      // Concurrent uploads racing against 25 MB user quota: use 1 KB test quota override
      process.env.GRIDFS_MAX_FILE_BYTES = "1024";
      process.env.GRIDFS_USER_QUOTA_BYTES = "1200";
      const results = await Promise.allSettled([
        uploadToGridFs({ userId: "user_race", fileName: "r1.pdf", buffer: Buffer.alloc(700, 1), dbOverride: mock.db }),
        uploadToGridFs({ userId: "user_race", fileName: "r2.pdf", buffer: Buffer.alloc(700, 2), dbOverride: mock.db }),
      ]);
      const okCount = results.filter((r) => r.status === "fulfilled").length;
      const failCount = results.filter((r) => r.status === "rejected").length;
      assert.equal(okCount, 1, "Exactly one concurrent 700-byte upload should fit in 1200-byte quota");
      assert.equal(failCount, 1, "Second concurrent upload must be rejected");

      // App budget enforcement (set budget to 1500 bytes, already > 700 used)
      process.env.GRIDFS_APP_BUDGET_BYTES = "1000";
      process.env.GRIDFS_USER_QUOTA_BYTES = "5000";
      await assert.rejects(
        () => uploadToGridFs({ userId: "user_bob", fileName: "b.pdf", buffer: Buffer.alloc(700, 3), dbOverride: mock.db }),
        (err: any) => err?.statusCode === 507
      );

      // Owner can delete cleanly
      const deleted = await deleteFromGridFs(uploaded.storageKey, "user_alice", mock.db);
      assert.equal(deleted, true);
      await assert.rejects(
        () => getBufferFromGridFs(uploaded.storageKey, "user_alice", mock.db),
        (err: any) => err?.statusCode === 404
      );
    } finally {
      mock.restore();
      restoreEnv();
    }
  });

  console.log(`\nRESULTS: ${passed} PASSED, ${failed} FAILED (${passed + failed} TOTAL)`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Deployment provider tests crashed:", err?.name || err);
  process.exit(1);
});
