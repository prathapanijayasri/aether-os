import assert from "node:assert/strict";
import mongoose from "mongoose";
import Chunk from "../models/Chunk.js";
import {
  hybridSearchUserKnowledge,
} from "../services/search/embeddingSearchService.js";

async function runTests() {
  console.log("=== Running Vector Search & Tenant Isolation Tests ===\n");
  let passed = 0;
  let failed = 0;

  async function recordAsync(name: string, fn: () => Promise<void>) {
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

  // Save original Chunk methods
  const originalAggregate = Chunk.aggregate;
  const originalFind = Chunk.find;

  // Test 1: Empty search query throws Error
  await recordAsync("Test 1: Empty search query throws error", async () => {
    await assert.rejects(
      async () => {
        await hybridSearchUserKnowledge("   ", "user_123");
      },
      { message: "Search query cannot be empty" }
    );
  });

  // Test 2: In-operator vector search includes itemId and userId in $vectorSearch.filter
  await recordAsync("Test 2: Vector search includes both userId and itemId in $vectorSearch.filter", async () => {
    let capturedPipeline: any[] = [];
    const validItemId = new mongoose.Types.ObjectId().toString();

    // Mock Chunk.aggregate
    Chunk.aggregate = (async (pipeline: any[]) => {
      capturedPipeline = pipeline;
      return [
        {
          _id: new mongoose.Types.ObjectId(),
          text: "Item-scoped vector chunk",
          score: 0.95,
          itemId: new mongoose.Types.ObjectId(validItemId),
        },
      ];
    }) as any;

    // Mock Chunk.find for keyword search
    Chunk.find = (() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [],
        }),
      }),
    })) as any;

    const results = await hybridSearchUserKnowledge(
      "test query",
      "user_target_456",
      5,
      "vector",
      validItemId
    );

    assert.equal(results.length, 1);
    assert.equal(results[0].itemId, validItemId);

    // Verify $vectorSearch stage
    const vectorStage = capturedPipeline[0].$vectorSearch;
    assert.ok(vectorStage, "First pipeline stage must be $vectorSearch");
    assert.equal(vectorStage.filter.userId, "user_target_456", "Tenant userId must be in filter");
    assert.ok(vectorStage.filter.itemId instanceof mongoose.Types.ObjectId, "itemId must be in filter as ObjectId");
    assert.equal(vectorStage.filter.itemId.toString(), validItemId);
  });

  // Test 3: Fallback when Atlas lacks itemId filter in index
  await recordAsync("Test 3: Fallback triggers when Atlas rejects itemId filter", async () => {
    const validItemId = new mongoose.Types.ObjectId().toString();
    const pipelinesExecuted: any[][] = [];

    // Simulate Atlas error on first aggregate call
    let callCount = 0;
    Chunk.aggregate = (async (pipeline: any[]) => {
      callCount++;
      pipelinesExecuted.push(pipeline);
      if (callCount === 1) {
        const err: any = new Error("Path 'itemId' needs to be indexed as a filter");
        err.codeName = "BadValue";
        throw err;
      }
      return [
        {
          _id: new mongoose.Types.ObjectId(),
          text: "Fallback recovered chunk",
          score: 0.88,
          itemId: new mongoose.Types.ObjectId(validItemId),
        },
      ];
    }) as any;

    const results = await hybridSearchUserKnowledge(
      "test query",
      "user_target_456",
      5,
      "vector",
      validItemId
    );

    assert.equal(results.length, 1);
    assert.equal(results[0].text, "Fallback recovered chunk");
    assert.equal(pipelinesExecuted.length, 2, "Should execute fallback pipeline after index error");

    // Check first pipeline (attempted direct filter)
    assert.ok(pipelinesExecuted[0][0].$vectorSearch.filter.itemId);

    // Check second pipeline (fallback to userId filter + $match post-filter)
    const fallbackVector = pipelinesExecuted[1][0].$vectorSearch;
    assert.deepEqual(fallbackVector.filter, { userId: "user_target_456" });
    const postMatch = pipelinesExecuted[1][1].$match;
    assert.ok(postMatch.itemId instanceof mongoose.Types.ObjectId);
    assert.equal(postMatch.itemId.toString(), validItemId);
  });

  // Test 4: Tenant isolation - query always filters by target userId
  await recordAsync("Test 4: Tenant isolation strictly enforced on both vector and keyword queries", async () => {
    let capturedVectorFilter: any = null;
    let capturedKeywordQuery: any = null;

    Chunk.aggregate = (async (pipeline: any[]) => {
      capturedVectorFilter = pipeline[0].$vectorSearch.filter;
      return [];
    }) as any;

    Chunk.find = ((query: any) => {
      capturedKeywordQuery = query;
      return {
        sort: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      };
    }) as any;

    const targetUser = "tenant_alpha_999";
    await hybridSearchUserKnowledge("confidential data", targetUser, 5, "hybrid");

    assert.equal(capturedVectorFilter.userId, targetUser);
    assert.equal(capturedKeywordQuery.userId, targetUser);
  });

  // Test 5: Invalid itemId string does not contaminate filters
  await recordAsync("Test 5: Non-ObjectId itemId is safely ignored without throwing", async () => {
    let capturedFilter: any = null;
    let capturedKeywordQuery: any = null;

    Chunk.aggregate = (async (pipeline: any[]) => {
      capturedFilter = pipeline[0].$vectorSearch.filter;
      return [];
    }) as any;

    Chunk.find = ((query: any) => {
      capturedKeywordQuery = query;
      return {
        sort: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      };
    }) as any;

    // Passing invalid itemId
    await hybridSearchUserKnowledge("query", "user_123", 5, "hybrid", "not-a-valid-id-123");

    assert.equal(capturedFilter.userId, "user_123");
    assert.equal(capturedFilter.itemId, undefined, "Invalid itemId must not be added to vector filter");
    assert.equal(capturedKeywordQuery.itemId, undefined, "Invalid itemId must not be added to keyword query");
  });

  // Test 6: Hybrid search RRF score combination merges vector and keyword matches
  await recordAsync("Test 6: Hybrid RRF merges and ranks vector and keyword results", async () => {
    const itemId1 = new mongoose.Types.ObjectId().toString();
    const itemId2 = new mongoose.Types.ObjectId().toString();
    const sharedId = new mongoose.Types.ObjectId().toString();

    Chunk.aggregate = (async () => [
      {
        _id: new mongoose.Types.ObjectId(sharedId),
        text: "Dual matching chunk found by both vector and keyword",
        score: 0.95,
        itemId: new mongoose.Types.ObjectId(itemId1),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        text: "Vector-only matching chunk about RocksDB",
        score: 0.85,
        itemId: new mongoose.Types.ObjectId(itemId1),
      },
    ]) as any;

    Chunk.find = (() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: new mongoose.Types.ObjectId(sharedId),
              text: "Dual matching chunk found by both vector and keyword",
              score: 3.0,
              itemId: new mongoose.Types.ObjectId(itemId1),
            },
            {
              _id: new mongoose.Types.ObjectId(),
              text: "Keyword-only matching chunk about LSM trees",
              score: 2.5,
              itemId: new mongoose.Types.ObjectId(itemId2),
            },
          ],
        }),
      }),
    })) as any;

    const results = await hybridSearchUserKnowledge("RocksDB LSM", "user_123", 5, "hybrid");

    assert.equal(results.length, 3);
    // The chunk appearing in both vector and keyword should have the highest RRF score and matchType 'hybrid'
    assert.equal(results[0]._id, sharedId);
    assert.equal(results[0].matchType, "hybrid");
    assert.ok(results[0].score > results[1].score);

    // Other chunks should have 'vector' or 'keyword'
    const otherTypes = results.slice(1).map((r) => r.matchType);
    assert.ok(otherTypes.includes("vector"));
    assert.ok(otherTypes.includes("keyword"));
  });

  // Restore mocks
  Chunk.aggregate = originalAggregate;
  Chunk.find = originalFind;

  console.log(`\nVector Search & Tenant Isolation Tests Completed: ${passed} Passed, ${failed} Failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("Test runner threw uncaught error:", err);
  process.exit(1);
});
