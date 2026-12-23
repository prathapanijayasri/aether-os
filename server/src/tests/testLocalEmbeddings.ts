/**
 * Targeted tests & optional live benchmark for Option B local CPU embeddings
 * (`@huggingface/transformers` + `Xenova/bge-small-en-v1.5`, q8, CLS, L2 normalized).
 *
 * Offline unit tests run by default. Pass `--live` to download (if uncached),
 * verify 384-d real ONNX inference, check retrieval similarity, and benchmark RAM/latency.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

process.env.NODE_ENV = "development";
delete process.env.EMBEDDING_PROVIDER;
delete process.env.ALLOW_CROSS_PROVIDER_BGE_MIX;
delete process.env.BGE_APPLY_QUERY_PREFIX;

import {
  BGE_QUERY_INSTRUCTION,
  EMBEDDING_DIMENSIONS,
  classifyHuggingFaceError,
  generateEmbedding,
  getCompatibleEmbeddingVersions,
  getEmbeddingMetadata,
  getEmbeddingProvider,
  shouldApplyBgeQueryPrefix,
  validateEmbeddingVector,
} from "../services/ai/embeddingService.js";
import {
  getLocalEmbeddingCacheDir,
  loadLocalEmbeddingPipeline,
  resetLocalEmbeddingProviderForTesting,
} from "../services/ai/localEmbeddingProvider.js";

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

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function l2Norm(a: number[]): number {
  return Math.sqrt(a.reduce((acc, v) => acc + v * v, 0));
}

function dirSizeBytes(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function makeUnitVec(seed: number): number[] {
  const arr = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Math.sin(seed + i * 0.1));
  const n = l2Norm(arr);
  return arr.map((v) => v / n);
}

async function runOfflineTests() {
  console.log("=== Local & Hosted Embedding Unit Tests (Offline) ===\n");

  await test("1.1 Provider selection defaults to local in dev, cloudflare in prod with CF creds, huggingface without CF creds", () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origProvider = process.env.EMBEDDING_PROVIDER;
    const origCfAcc = process.env.CF_ACCOUNT_ID;
    const origCfTok = process.env.CF_API_TOKEN;
    try {
      delete process.env.EMBEDDING_PROVIDER;
      process.env.NODE_ENV = "development";
      assert.equal(getEmbeddingProvider(), "local");

      process.env.NODE_ENV = "production";
      delete process.env.CF_ACCOUNT_ID;
      delete process.env.CF_API_TOKEN;
      assert.equal(getEmbeddingProvider(), "huggingface");

      process.env.CF_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
      process.env.CF_API_TOKEN = "cfut_test_token_value_12345";
      assert.equal(getEmbeddingProvider(), "cloudflare");

      process.env.EMBEDDING_PROVIDER = "local";
      assert.equal(getEmbeddingProvider(), "local");
      process.env.EMBEDDING_PROVIDER = "huggingface";
      assert.equal(getEmbeddingProvider(), "huggingface");
      process.env.EMBEDDING_PROVIDER = "cloudflare";
      assert.equal(getEmbeddingProvider(), "cloudflare");
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      if (origProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = origProvider;
      if (origCfAcc === undefined) delete process.env.CF_ACCOUNT_ID;
      else process.env.CF_ACCOUNT_ID = origCfAcc;
      if (origCfTok === undefined) delete process.env.CF_API_TOKEN;
      else process.env.CF_API_TOKEN = origCfTok;
    }
  });

  await test("1.2 Query instruction applies only to queries and respects env flag", () => {
    assert.equal(shouldApplyBgeQueryPrefix("document"), false);
    assert.equal(shouldApplyBgeQueryPrefix(undefined), false);
    assert.equal(shouldApplyBgeQueryPrefix("query"), true);
    process.env.BGE_APPLY_QUERY_PREFIX = "false";
    assert.equal(shouldApplyBgeQueryPrefix("query"), false);
    delete process.env.BGE_APPLY_QUERY_PREFIX;
  });

  await test("1.3 Embedding metadata & version compatibility guard prevent silent mixing", () => {
    const localMeta = getEmbeddingMetadata("local");
    const hfMeta = getEmbeddingMetadata("huggingface");
    assert.equal(localMeta.dimensions, 384);
    assert.equal(localMeta.pooling, "cls");
    assert.equal(localMeta.normalized, true);
    assert.equal(localMeta.maxTokens, 512);
    assert.notEqual(localMeta.version, hfMeta.version);

    const compatDefault = getCompatibleEmbeddingVersions("local");
    assert.equal(compatDefault.has(localMeta.version), true);
    assert.equal(compatDefault.has(hfMeta.version), false);

    process.env.ALLOW_CROSS_PROVIDER_BGE_MIX = "true";
    const compatMixed = getCompatibleEmbeddingVersions("local");
    assert.equal(compatMixed.has(hfMeta.version), true);
    delete process.env.ALLOW_CROSS_PROVIDER_BGE_MIX;
  });

  await test("1.4 Error classification maps 402, 401/403, 429, 503 cleanly", () => {
    const e402 = classifyHuggingFaceError({ name: "ProviderApiError", httpResponse: { status: 402 } });
    assert.equal(e402.statusCode, 402);
    assert.equal(e402.retryable, false);

    const e401 = classifyHuggingFaceError({ name: "ProviderApiError", httpResponse: { status: 401 } });
    assert.equal(e401.statusCode, 401);
    assert.equal(e401.retryable, false);
    assert.equal(e401.code, "AUTH_ERROR");

    const e403 = classifyHuggingFaceError({ name: "ProviderApiError", httpResponse: { status: 403 } });
    assert.equal(e403.statusCode, 403);
    assert.equal(e403.retryable, false);

    const e429 = classifyHuggingFaceError({ name: "ProviderApiError", httpResponse: { status: 429 } });
    assert.equal(e429.statusCode, 429);
    assert.equal(e429.retryable, true);
    assert.equal(e429.code, "RATE_LIMITED");

    const e503 = classifyHuggingFaceError({ name: "ProviderApiError", httpResponse: { status: 503 } });
    assert.equal(e503.statusCode, 503);
    assert.equal(e503.retryable, true);
  });

  await test("1.5 validateEmbeddingVector rejects wrong dims, NaN, Infinity, zeros, non-arrays", () => {
    assert.throws(() => validateEmbeddingVector("not-array"));
    assert.throws(() => validateEmbeddingVector([1, 2, 3]));
    assert.throws(() => validateEmbeddingVector(new Array(384).fill(0)));
    const withNaN = makeUnitVec(1);
    withNaN[10] = Number.NaN;
    assert.throws(() => validateEmbeddingVector(withNaN));
    const withInf = makeUnitVec(2);
    withInf[5] = Number.POSITIVE_INFINITY;
    assert.throws(() => validateEmbeddingVector(withInf));
    assert.equal(validateEmbeddingVector(makeUnitVec(3)).length, 384);
  });

  await test("1.6 generateEmbedding passes BGE prefix for query only & serializes local pipeline", async () => {
    let seenInputs: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    resetLocalEmbeddingProviderForTesting(async (input: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      seenInputs.push(input);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return { data: makeUnitVec(seenInputs.length) };
    });

    try {
      const [v1, v2] = await Promise.all([
        generateEmbedding("Kafka consumer groups", { provider: "local", inputType: "query" }),
        generateEmbedding("Kafka partitions replicate across brokers.", { provider: "local", inputType: "document" }),
      ]);
      assert.equal(v1.length, 384);
      assert.equal(v2.length, 384);
      assert.equal(maxInFlight, 1, "Local ONNX calls must serialize with concurrency = 1");
      assert.equal(seenInputs[0].startsWith(BGE_QUERY_INSTRUCTION), true);
      assert.equal(seenInputs[1].startsWith(BGE_QUERY_INSTRUCTION), false);
    } finally {
      resetLocalEmbeddingProviderForTesting(null);
    }
  });
}

async function runLiveBenchmark() {
  console.log("\n=== Live Local BGE-small-en-v1.5 (ONNX q8, CPU) Benchmark ===\n");
  resetLocalEmbeddingProviderForTesting(null);
  process.env.EMBEDDING_PROVIDER = "local";

  const cacheDir = getLocalEmbeddingCacheDir();
  const baselineRssMb = process.memoryUsage().rss / (1024 * 1024);
  let peakRssMb = baselineRssMb;
  const trackPeak = () => {
    const rssMb = process.memoryUsage().rss / (1024 * 1024);
    if (rssMb > peakRssMb) peakRssMb = rssMb;
  };

  console.log(`Cache dir: ${cacheDir}`);
  console.log(`Baseline RSS: ${baselineRssMb.toFixed(1)} MB`);

  const loadStart = Date.now();
  await loadLocalEmbeddingPipeline();
  const loadMs = Date.now() - loadStart;
  const postLoadRssMb = process.memoryUsage().rss / (1024 * 1024);
  trackPeak();

  const modelBytes = dirSizeBytes(cacheDir);
  console.log(`Model cache size on disk: ${(modelBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`Model load time (first run includes download if uncached): ${loadMs} ms`);
  console.log(`Post-load RSS: ${postLoadRssMb.toFixed(1)} MB`);

  // Single query embedding
  const qStart = Date.now();
  const queryVec = await generateEmbedding("How does Redis BullMQ handle failed document retries?", {
    provider: "local",
    inputType: "query",
  });
  const qMs = Date.now() - qStart;
  trackPeak();

  const qNorm = l2Norm(queryVec);
  console.log(`Single query latency: ${qMs} ms | dims=${queryVec.length} | L2 norm=${qNorm.toFixed(5)}`);
  assert.equal(queryVec.length, 384);
  assert.ok(Math.abs(qNorm - 1.0) < 0.01, `Expected L2-normalized vector, got norm=${qNorm}`);

  // 29 representative document chunks (~1000 chars style technical text)
  const topics = [
    "BullMQ uses Redis streams and job states (waiting, active, completed, failed). When removeOnFail is false, calling existingJob.retry('failed') resets attempts and re-queues the failed document job without duplicating active job IDs.",
    "MongoDB Atlas Vector Search indexes 384-dimensional cosine vectors in the chunks collection with userId and itemId pre-filters for strict multi-tenant data isolation.",
    "React Router manages protected client routes with Clerk authentication tokens retrieved fresh on every authenticated API request using getToken().",
    "HTTP Strict Transport Security, Content-Security-Policy, and rate limiting with Retry-After headers protect REST APIs from abuse and cross-origin attacks.",
    "Cloudflare R2 provides S3-compatible object storage for uploaded PDF documents with bounded timeouts and safe fallback handling in local development.",
    "Reciprocal Rank Fusion merges vector semantic rankings and MongoDB full-text keyword rankings deterministically using k=60 without relying on uncalibrated score scales.",
    "Sourdough bread fermentation relies on wild yeast and lactic acid bacteria to develop complex flavor profiles during overnight cold proofing.",
    "Photosynthesis converts light energy into chemical energy inside chloroplasts, producing glucose and oxygen from carbon dioxide and water.",
  ];
  const chunks: string[] = Array.from({ length: 29 }, (_, idx) => {
    const base = topics[idx % topics.length];
    return `Section ${idx + 1}: ${base} Additional technical context explaining reliability, latency bounds, error handling, and clean resource teardown for production software systems.`;
  });

  const chunkVectors: number[][] = [];
  const batchStart = Date.now();
  for (const text of chunks) {
    const vec = await generateEmbedding(text, { provider: "local", inputType: "document" });
    chunkVectors.push(vec);
    trackPeak();
  }
  const batchMs = Date.now() - batchStart;
  const avgChunkMs = batchMs / chunks.length;
  const finalMem = process.memoryUsage();

  // Retrieval sanity check: BullMQ chunk should score highest against the BullMQ query
  const scored = chunkVectors
    .map((v, i) => ({ i, topic: i % topics.length, sim: cosineSimilarity(queryVec, v) }))
    .sort((a, b) => b.sim - a.sim);

  console.log(`29-chunk sequential latency: ${batchMs} ms total (${avgChunkMs.toFixed(1)} ms/chunk)`);
  console.log(`Peak RSS during benchmark: ${peakRssMb.toFixed(1)} MB`);
  console.log(`Final RSS: ${(finalMem.rss / (1024 * 1024)).toFixed(1)} MB | HeapUsed: ${(finalMem.heapUsed / (1024 * 1024)).toFixed(1)} MB`);
  console.log(
    `Top-3 retrieval hits for BullMQ query: ${scored
      .slice(0, 3)
      .map((s) => `chunk#${s.i + 1}(topic=${s.topic}, cos=${s.sim.toFixed(4)})`)
      .join(", ")}`
  );
  console.log(
    `Bottom-1 hit (unrelated topic): chunk#${scored[scored.length - 1].i + 1}(topic=${scored[scored.length - 1].topic}, cos=${scored[scored.length - 1].sim.toFixed(4)})`
  );
  assert.equal(scored[0].topic, 0, "Expected BullMQ chunk (topic 0) to rank #1 for BullMQ query");

  // Also check query with vs without BGE instruction prefix
  const queryVecNoPrefix = await generateEmbedding("How does Redis BullMQ handle failed document retries?", {
    provider: "local",
    inputType: "document",
  });
  const prefixDrift = cosineSimilarity(queryVec, queryVecNoPrefix);
  const noPrefixTop = cosineSimilarity(queryVecNoPrefix, chunkVectors[0]);
  console.log(
    `Query prefix parity: cos(with_prefix, no_prefix)=${prefixDrift.toFixed(4)} | doc#1 sim with_prefix=${scored[0].sim.toFixed(4)} vs no_prefix=${noPrefixTop.toFixed(4)}`
  );
}

async function main() {
  await runOfflineTests();
  if (process.argv.includes("--live")) {
    await runLiveBenchmark();
  }
  console.log(`\nRESULTS: ${passed} PASSED, ${failed} FAILED (${passed + failed} TOTAL)`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Local embedding test failed:", err?.name || err, err?.message || "");
  process.exit(1);
});
