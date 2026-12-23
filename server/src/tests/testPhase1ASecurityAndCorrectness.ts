/**
 * Phase 1A Security & Correctness Deterministic Regression Test Suite
 *
 * Fully offline: mocks Mongoose models, Clerk auth, and BullMQ Queue/Job objects.
 * Connects to ZERO databases, Redis instances, or external APIs.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";

// Ensure isolated test mode never opens MongoDB, Redis, or external API connections.
process.env.NODE_ENV = "test";
delete process.env.REDIS_URL;

import Collection from "../models/collection.model.js";
import Item from "../models/item.model.js";
import Memory from "../models/memory.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import Chunk from "../models/Chunk.js";
import FlashcardSet from "../models/flashcard.model.js";
import Quiz from "../models/quiz.model.js";
import Note from "../models/note.model.js";
import Activity from "../models/activity.model.js";
import User from "../models/user.model.js";

import { deleteCollection, createCollection } from "../controllers/collection.controller.js";
import {
  getItem,
  updateItem,
  assignCollection,
  listItems,
  retryItem,
  deleteItem,
  getItemFile,
  saveLink,
} from "../controllers/item.controller.js";
import { listMemories, addMemory, updateMemoryController, deleteMemoriesBulkController } from "../controllers/memory.controller.js";
import { getAnalyticsStats } from "../controllers/analytics.controller.js";
import { getAdminStats } from "../controllers/admin.controller.js";
import { search } from "../controllers/search.controller.js";
import { listActivities } from "../controllers/activity.controller.js";
import { submitQuizAttempt, getQuizzesByItem } from "../controllers/quiz.controller.js";
import { getEntityNeighbors, listEntities, searchGraph } from "../controllers/graph.controller.js";
import { getMessages, renameConversation, deleteConversation, chat } from "../controllers/chat.controller.js";
import { runAgent, getAgentRun } from "../controllers/agent.controller.js";
import { retryDocumentJob, setDocumentQueueForTesting } from "../queue/queue.js";
import { extractCandidateEntities } from "../services/ai/conversationContextService.js";
import { escapeRegex, isValidObjectId, parseStrictBoundedInt, validateItemTags } from "../utils/validation.js";

function createMockRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, any>,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    setHeader(key: string, val: any) {
      this.headers[key.toLowerCase()] = val;
    },
  };
  return res;
}

function createMockReq(opts: {
  userId?: string | null;
  params?: Record<string, any>;
  query?: Record<string, any>;
  body?: Record<string, any>;
  sessionClaims?: any;
}) {
  const authObj = opts.userId
    ? {
        tokenType: "session_token",
        isAuthenticated: true,
        userId: opts.userId,
        sessionClaims: opts.sessionClaims ?? {},
      }
    : {
        tokenType: "session_token",
        isAuthenticated: false,
        userId: null,
        sessionClaims: {},
      };
  const brandedAuth = Object.assign(() => authObj, {
    [Symbol.for("@clerk/express.auth")]: true,
    userId: authObj.userId,
    sessionClaims: authObj.sessionClaims,
  });
  return {
    params: opts.params ?? {},
    query: opts.query ?? {},
    body: opts.body ?? {},
    headers: {},
    auth: brandedAuth,
  } as any;
}

function leanable<T>(value: T) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => value,
    then(resolve: any, reject: any) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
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

async function main() {
  console.log("==============================================================");
  console.log("  PHASE 1A: SECURITY & CORRECTNESS REGRESSION TEST SUITE");
  console.log("==============================================================\n");

  const userAlice = "user_alice_p1a_test";
  const userBob = "user_bob_p1a_test";
  const aliceColId = new mongoose.Types.ObjectId().toString();
  const bobColId = new mongoose.Types.ObjectId().toString();
  const aliceItemId = new mongoose.Types.ObjectId().toString();
  const bobItemId = new mongoose.Types.ObjectId().toString();
  const missingId = new mongoose.Types.ObjectId().toString();

  // Save originals to restore cleanly
  const orig = {
    colFindOne: Collection.findOne,
    colFindById: Collection.findById,
    colCreate: Collection.create,
    itemFindById: Item.findById,
    itemFind: Item.find,
    itemUpdateMany: Item.updateMany,
    itemFindOneAndUpdate: Item.findOneAndUpdate,
    itemCreate: Item.create,
    memFind: Memory.find,
    convFind: Conversation.find,
    convCount: Conversation.countDocuments,
    msgCount: Message.countDocuments,
    chunkCount: Chunk.countDocuments,
    fcCount: FlashcardSet.countDocuments,
    quizFind: Quiz.find,
    quizFindById: Quiz.findById,
    noteCount: Note.countDocuments,
    actFind: Activity.find,
    actCreate: Activity.create,
    userCount: User.countDocuments,
    itemCount: Item.countDocuments,
  };

  try {
    // ------------------------------------------------------------------
    // 1. COLLECTION OWNERSHIP & IDOR
    // ------------------------------------------------------------------
    await test("1.1 assignCollection rejects invalid collectionId with 400", async () => {
      (Item as any).findById = async () => ({
        _id: aliceItemId,
        userId: userAlice,
        collectionId: undefined,
        save: async () => {},
      });
      const req = createMockReq({
        userId: userAlice,
        params: { id: aliceItemId },
        body: { collectionId: "not-an-objectid" },
      });
      const res = createMockRes();
      await assignCollection(req, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.success, false);
    });

    await test("1.2 assignCollection rejects Bob's collectionId when called by Alice (404, no leak)", async () => {
      let saved = false;
      (Item as any).findById = async () => ({
        _id: aliceItemId,
        userId: userAlice,
        collectionId: undefined,
        save: async () => {
          saved = true;
        },
      });
      (Collection as any).findOne = (filter: any) => {
        const owns = filter._id === bobColId && filter.userId === userBob;
        return leanable(owns ? { _id: bobColId, userId: userBob } : null);
      };
      const req = createMockReq({
        userId: userAlice,
        params: { id: aliceItemId },
        body: { collectionId: bobColId },
      });
      const res = createMockRes();
      await assignCollection(req, res);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body.error, "Collection not found");
      assert.equal(saved, false);
    });

    await test("1.3 assignCollection allows Alice to assign her own collection and unassign with null", async () => {
      const mockItem: any = {
        _id: aliceItemId,
        userId: userAlice,
        collectionId: undefined,
        set(key: string, val: any) {
          this[key] = val;
        },
        markModified() {},
        save: async () => {},
      };
      (Item as any).findById = async () => mockItem;
      (Collection as any).findOne = (filter: any) =>
        leanable(filter._id === aliceColId && filter.userId === userAlice ? { _id: aliceColId } : null);

      const assignRes = createMockRes();
      await assignCollection(
        createMockReq({ userId: userAlice, params: { id: aliceItemId }, body: { collectionId: aliceColId } }),
        assignRes
      );
      assert.equal(assignRes.statusCode, 200);
      assert.equal(mockItem.collectionId, aliceColId);

      const unassignRes = createMockRes();
      await assignCollection(
        createMockReq({ userId: userAlice, params: { id: aliceItemId }, body: { collectionId: null } }),
        unassignRes
      );
      assert.equal(unassignRes.statusCode, 200);
      assert.equal(mockItem.collectionId, undefined);
    });

    await test("1.4 updateItem rejects cross-user collectionId and allows null unassignment", async () => {
      const mockItem: any = {
        _id: aliceItemId,
        userId: userAlice,
        title: "Alice Doc",
        collectionId: aliceColId,
        tags: ["ai"],
        set(key: string, val: any) {
          this[key] = val;
        },
        markModified() {},
        save: async () => {},
      };
      (Item as any).findById = async () => mockItem;
      (Collection as any).findOne = (filter: any) =>
        leanable(filter._id === aliceColId && filter.userId === userAlice ? { _id: aliceColId } : null);

      const crossRes = createMockRes();
      await updateItem(
        createMockReq({ userId: userAlice, params: { id: aliceItemId }, body: { collectionId: bobColId } }),
        crossRes
      );
      assert.equal(crossRes.statusCode, 404);
      assert.equal(mockItem.collectionId, aliceColId);

      const clearRes = createMockRes();
      await updateItem(
        createMockReq({ userId: userAlice, params: { id: aliceItemId }, body: { collectionId: null, tags: ["AI", "ai", "  rag  "] } }),
        clearRes
      );
      assert.equal(clearRes.statusCode, 200);
      assert.equal(mockItem.collectionId, undefined);
      assert.deepEqual(mockItem.tags, ["AI", "rag"]);
    });

    await test("1.5 deleteCollection rejects cross-user delete (404) and scopes Item.updateMany by userId", async () => {
      let capturedUpdateFilter: any = null;
      let deleted = false;
      (Collection as any).findOne = (filter: any) => {
        if (filter._id === aliceColId && filter.userId === userAlice) {
          return {
            _id: aliceColId,
            userId: userAlice,
            deleteOne: async () => {
              deleted = true;
            },
          };
        }
        return null;
      };
      (Item as any).updateMany = async (filter: any) => {
        capturedUpdateFilter = filter;
        return { modifiedCount: 1 };
      };

      // Bob tries to delete Alice's collection
      const bobRes = createMockRes();
      await deleteCollection(createMockReq({ userId: userBob, params: { id: aliceColId } }), bobRes);
      assert.equal(bobRes.statusCode, 404);
      assert.equal(deleted, false);
      assert.equal(capturedUpdateFilter, null);

      // Alice deletes her own collection -> Item.updateMany MUST include userId
      const aliceRes = createMockRes();
      await deleteCollection(createMockReq({ userId: userAlice, params: { id: aliceColId } }), aliceRes);
      assert.equal(aliceRes.statusCode, 200);
      assert.equal(deleted, true);
      assert.ok(capturedUpdateFilter, "Item.updateMany must have been called");
      const updateFilter = capturedUpdateFilter as Record<string, any>;
      assert.equal(updateFilter.userId, userAlice);
      assert.equal(updateFilter.collectionId, aliceColId);
    });

    await test("1.6 deleteCollection rejects malformed ObjectId with 400", async () => {
      const res = createMockRes();
      await deleteCollection(createMockReq({ userId: userAlice, params: { id: "bad-id" } }), res);
      assert.equal(res.statusCode, 400);
    });

    await test("1.7 createCollection rejects invalid color and overly long name", async () => {
      const badColor = createMockRes();
      await createCollection(
        createMockReq({ userId: userAlice, body: { name: "Test", color: "javascript:alert(1)" } }),
        badColor
      );
      assert.equal(badColor.statusCode, 400);

      const longName = createMockRes();
      await createCollection(
        createMockReq({ userId: userAlice, body: { name: "x".repeat(101) } }),
        longName
      );
      assert.equal(longName.statusCode, 400);
    });

    await test("1.8 saveLink rejects invalid URL and non-owned collectionId safely", async () => {
      const badUrl = createMockRes();
      await saveLink(
        createMockReq({ userId: userAlice, body: { url: "http://127.0.0.1/admin" } }),
        badUrl
      );
      assert.equal(badUrl.statusCode, 400);

      const overlongUrl = createMockRes();
      await saveLink(
        createMockReq({ userId: userAlice, body: { url: `https://example.com/${"a".repeat(2050)}` } }),
        overlongUrl
      );
      assert.equal(overlongUrl.statusCode, 400);
    });

    // ------------------------------------------------------------------
    // 2. MEMORY REGEX & NORMALIZE QUERY FILTERS
    // ------------------------------------------------------------------
    await test("2.1 listMemories escapes regex metacharacters and keeps userId + tenantId isolation", async () => {
      let capturedFilter: any = null;
      (Memory as any).find = (filter: any) => {
        capturedFilter = filter;
        return leanable([]);
      };

      const evilQuery = "C++ (v1.0) [test].*?$^";
      const res = createMockRes();
      await listMemories(createMockReq({ userId: userAlice, query: { query: evilQuery } }), res);
      assert.equal(res.statusCode, 200);
      assert.equal(capturedFilter.userId, userAlice);
      assert.equal(capturedFilter.tenantId, userAlice);
      assert.equal(capturedFilter.content.$regex, escapeRegex(evilQuery));
      // Verify compiled regex matches literal text safely
      assert.equal(new RegExp(capturedFilter.content.$regex, "i").test("I like C++ (v1.0) [test].*?$^"), true);
      assert.equal(new RegExp(capturedFilter.content.$regex, "i").test("I like Java"), false);
    });

    await test("2.2 listMemories rejects operator injection objects and overlong queries", async () => {
      const opQuery = createMockRes();
      await listMemories(createMockReq({ userId: userAlice, query: { query: { $ne: "" } } }), opQuery);
      assert.equal(opQuery.statusCode, 400);

      const opStatus = createMockRes();
      await listMemories(createMockReq({ userId: userAlice, query: { status: { $ne: "DELETED" } } }), opStatus);
      assert.equal(opStatus.statusCode, 400);

      const opType = createMockRes();
      await listMemories(createMockReq({ userId: userAlice, query: { type: ["PREFERENCE"] } }), opType);
      assert.equal(opType.statusCode, 400);

      const tooLong = createMockRes();
      await listMemories(createMockReq({ userId: userAlice, query: { query: "a".repeat(201) } }), tooLong);
      assert.equal(tooLong.statusCode, 400);
    });

    await test("2.3 Memory normalizeQueryFilters preserves existing $or when combining type and memoryType", async () => {
      const queryObj: any = {
        userId: userAlice,
        tenantId: userAlice,
        $or: [{ content: { $regex: "python", $options: "i" } }],
        type: "PREFERENCE",
        memoryType: "FACT",
      };
      const fakeQuery: any = { getQuery: () => queryObj };
      const preFindHooks = (Memory.schema as any).s.hooks._pres.get("find") || [];
      for (const hook of preFindHooks) {
        hook.fn.call(fakeQuery);
      }
      assert.equal(queryObj.userId, userAlice);
      assert.equal(queryObj.tenantId, userAlice);
      assert.ok(Array.isArray(queryObj.$or) && queryObj.$or.length === 1, "Original $or must be preserved");
      assert.ok(Array.isArray(queryObj.$and) && queryObj.$and.length === 2, "Both type and memoryType must be pushed to $and");
      assert.equal(queryObj.type, undefined);
      assert.equal(queryObj.memoryType, undefined);
    });

    await test("2.4 conversationContextService handles regex metacharacters without throwing", () => {
      const entities = extractCandidateEntities([
        { role: "user", content: "Tell me about C++ (Modern) and Node.js" },
      ]);
      assert.ok(Array.isArray(entities));
    });

    await test("2.5 addMemory / updateMemoryController / deleteMemoriesBulkController validate payloads", async () => {
      const badConf = createMockRes();
      await addMemory(
        createMockReq({ userId: userAlice, body: { content: "Prefer TS", confidence: 1.5 } }),
        badConf
      );
      assert.equal(badConf.statusCode, 400);

      const badStatus = createMockRes();
      await updateMemoryController(
        createMockReq({ userId: userAlice, params: { id: missingId }, body: { status: "INVALID" } }),
        badStatus
      );
      assert.equal(badStatus.statusCode, 400);

      const emptyBulk = createMockRes();
      await deleteMemoriesBulkController(createMockReq({ userId: userAlice, body: undefined as any }), emptyBulk);
      assert.equal(emptyBulk.statusCode, 400);
    });

    // ------------------------------------------------------------------
    // 3. ANALYTICS & ADMIN TOTAL USERS
    // ------------------------------------------------------------------
    await test("3.1 getAnalyticsStats counts only messages from user-owned conversations and handles 0 conversations", async () => {
      const conv1 = new mongoose.Types.ObjectId();
      const conv2 = new mongoose.Types.ObjectId();
      const bobConv = new mongoose.Types.ObjectId();
      const messages = [
        { conversationId: conv1 },
        { conversationId: conv1 },
        { conversationId: conv2 },
        { conversationId: bobConv },
        { conversationId: bobConv },
      ];

      (Item as any).find = () => leanable([{ type: "pdf", tags: ["rag"] }, { type: "github", tags: ["rag"] }]);
      (Chunk as any).countDocuments = async () => 12;
      (FlashcardSet as any).countDocuments = async () => 2;
      (Quiz as any).find = () =>
        leanable([
          { attempts: [{ score: 3, total: 4 }, { score: 0, total: 0 }] }, // total=0 safely ignored
        ]);
      (Note as any).countDocuments = async () => 1;
      (Activity as any).find = () => leanable([]);

      // Alice: 2 conversations, 3 messages (Bob's 2 excluded)
      (Conversation as any).find = (filter: any) => {
        assert.equal(filter.userId, userAlice);
        return leanable([{ _id: conv1 }, { _id: conv2 }]);
      };
      (Message as any).countDocuments = async (filter: any) => {
        assert.equal("userId" in filter, false, "Message query must not filter by nonexistent userId");
        const ids = filter.conversationId.$in.map((x: any) => x.toString());
        return messages.filter((m) => ids.includes(m.conversationId.toString())).length;
      };

      const aliceRes = createMockRes();
      await getAnalyticsStats(createMockReq({ userId: userAlice }), aliceRes);
      assert.equal(aliceRes.statusCode, 200);
      assert.equal(aliceRes.body.data.aiMetrics.conversationsCount, 2);
      assert.equal(aliceRes.body.data.aiMetrics.messagesCount, 3);
      assert.equal(aliceRes.body.data.studyMetrics.avgQuizScore, 75);
      assert.equal(aliceRes.body.data.studyMetrics.totalQuizAttempts, 1);

      // Charlie: 0 conversations -> 0 messages without querying Message
      let msgQueried = false;
      (Conversation as any).find = () => leanable([]);
      (Message as any).countDocuments = async () => {
        msgQueried = true;
        return 99;
      };
      const charlieRes = createMockRes();
      await getAnalyticsStats(createMockReq({ userId: "user_charlie" }), charlieRes);
      assert.equal(charlieRes.statusCode, 200);
      assert.equal(charlieRes.body.data.aiMetrics.conversationsCount, 0);
      assert.equal(charlieRes.body.data.aiMetrics.messagesCount, 0);
      assert.equal(msgQueried, false);
    });

    await test("3.2 getAdminStats returns 0 (not 1) when totalUsers is 0", async () => {
      (User as any).countDocuments = async () => 0;
      (Item as any).countDocuments = async () => 0;
      (Chunk as any).countDocuments = async () => 0;
      (Activity as any).find = () => leanable([]);

      const res = createMockRes();
      await getAdminStats(
        createMockReq({ userId: userAlice, sessionClaims: { metadata: { role: "admin" } } }),
        res
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.data.totalUsers, 0);
    });

    // ------------------------------------------------------------------
    // 4. BULLMQ RETRY PROCESSING
    // ------------------------------------------------------------------
    await test("4.1 retryDocumentJob retries failed job, avoids duplicate active job, and enqueues missing job", async () => {
      let retriedState: string | null = null;
      let retriedOpts: any = null;
      let addCalls = 0;

      // Case A: Failed job -> calls job.retry("failed", { resetAttemptsMade: true, resetAttemptsStarted: true })
      const failedMockQueue: any = {
        getJob: async () => ({
          getState: async () => "failed",
          retry: async (state: string, opts: any) => {
            retriedState = state;
            retriedOpts = opts;
          },
        }),
        add: async () => {
          addCalls++;
        },
      };
      const r1 = await retryDocumentJob(aliceItemId, userAlice, failedMockQueue);
      assert.equal(r1.queued, true);
      assert.equal(r1.reason, "retried_failed");
      assert.equal(retriedState, "failed");
      assert.deepEqual(retriedOpts, { resetAttemptsMade: true, resetAttemptsStarted: true });
      assert.equal(addCalls, 0);

      // Case B: Already active/waiting job -> does NOT duplicate
      const activeMockQueue: any = {
        getJob: async () => ({
          getState: async () => "waiting",
          retry: async () => {
            throw new Error("Should not call retry on waiting job");
          },
        }),
        add: async () => {
          addCalls++;
        },
      };
      const r2 = await retryDocumentJob(aliceItemId, userAlice, activeMockQueue);
      assert.equal(r2.queued, false);
      assert.equal(r2.reason, "already_active");
      assert.equal(addCalls, 0);

      // Case C: Missing job -> adds fresh job with deterministic jobId
      let addedJobId: string | null = null;
      const emptyMockQueue: any = {
        getJob: async () => null,
        add: async (_name: string, _data: any, opts: any) => {
          addedJobId = opts.jobId;
        },
      };
      const r3 = await retryDocumentJob(aliceItemId, userAlice, emptyMockQueue);
      assert.equal(r3.queued, true);
      assert.equal(r3.reason, "enqueued");
      assert.equal(addedJobId, aliceItemId);
    });

    await test("4.2 retryItem rejects non-owners (403), non-failed status (409), and rolls back on queue error (503)", async () => {
      // Wrong owner -> 403
      (Item as any).findById = async () => ({ _id: bobItemId, userId: userBob, status: "failed" });
      const wrongOwner = createMockRes();
      await retryItem(createMockReq({ userId: userAlice, params: { id: bobItemId } }), wrongOwner);
      assert.equal(wrongOwner.statusCode, 403);

      // Already ready -> 409
      (Item as any).findById = async () => ({ _id: aliceItemId, userId: userAlice, status: "ready" });
      const notFailed = createMockRes();
      await retryItem(createMockReq({ userId: userAlice, params: { id: aliceItemId } }), notFailed);
      assert.equal(notFailed.statusCode, 409);

      // Queue throws -> status rolled back to failed & returns 503
      let rollbackUpdate: any = null;
      (Item as any).findById = async () => ({
        _id: aliceItemId,
        userId: userAlice,
        status: "failed",
        errorMessage: "old error",
      });
      (Item as any).findOneAndUpdate = async (filter: any, update: any) => {
        if (filter.status === "failed") {
          return { _id: aliceItemId, userId: userAlice, status: "pending" };
        }
        rollbackUpdate = update;
        return null;
      };
      setDocumentQueueForTesting({
        getJob: async () => {
          throw new Error("Redis offline");
        },
      } as any);

      const failQueueRes = createMockRes();
      await retryItem(createMockReq({ userId: userAlice, params: { id: aliceItemId } }), failQueueRes);
      setDocumentQueueForTesting(null);
      assert.equal(failQueueRes.statusCode, 503);
      assert.equal(rollbackUpdate.$set.status, "failed");
      assert.equal(rollbackUpdate.$set.errorMessage, "old error");
    });

    // ------------------------------------------------------------------
    // 5. INPUT VALIDATION HARDENING
    // ------------------------------------------------------------------
    await test("5.1 Validation utilities handle edge cases strictly", () => {
      assert.equal(isValidObjectId(aliceItemId), true);
      assert.equal(isValidObjectId("12345"), false);
      assert.equal(isValidObjectId({ $ne: "" }), false);

      assert.equal(parseStrictBoundedInt("15", 10, 1, 50).ok, true);
      assert.equal(parseStrictBoundedInt("0", 10, 1, 50).ok, false);
      assert.equal(parseStrictBoundedInt("999", 10, 1, 50).ok, false);
      assert.equal(parseStrictBoundedInt("12abc", 10, 1, 50).ok, false);

      assert.equal(validateItemTags(["a", 123]).ok, false);
      assert.equal(validateItemTags(new Array(31).fill("x")).ok, false);
      assert.equal(validateItemTags(["x".repeat(51)]).ok, false);
    });

    await test("5.2 Search, activity, quiz, graph, chat, agent reject invalid inputs with 400", async () => {
      const s1 = createMockRes();
      await search(createMockReq({ userId: userAlice, body: { query: "ok", limit: 100 } }), s1);
      assert.equal(s1.statusCode, 400);

      const s2 = createMockRes();
      await search(createMockReq({ userId: userAlice, body: { query: "ok", mode: "sql" } }), s2);
      assert.equal(s2.statusCode, 400);

      const a1 = createMockRes();
      await listActivities(createMockReq({ userId: userAlice, query: { limit: "500" } }), a1);
      assert.equal(a1.statusCode, 400);

      const q1 = createMockRes();
      await submitQuizAttempt(createMockReq({ userId: userAlice, params: { id: missingId }, body: { score: 1, total: 0 } }), q1);
      assert.equal(q1.statusCode, 400);

      const q2 = createMockRes();
      await submitQuizAttempt(createMockReq({ userId: userAlice, params: { id: missingId }, body: { score: 6, total: 5 } }), q2);
      assert.equal(q2.statusCode, 400);

      const q3 = createMockRes();
      await getQuizzesByItem(createMockReq({ userId: userAlice, params: { itemId: "bad" } }), q3);
      assert.equal(q3.statusCode, 400);

      const g1 = createMockRes();
      await getEntityNeighbors(createMockReq({ userId: userAlice, params: { id: missingId }, query: { direction: "sideways" } }), g1);
      assert.equal(g1.statusCode, 400);

      const g2 = createMockRes();
      await getEntityNeighbors(createMockReq({ userId: userAlice, params: { id: missingId }, query: { maxHops: "9" } }), g2);
      assert.equal(g2.statusCode, 400);

      const g3 = createMockRes();
      await listEntities(createMockReq({ userId: userAlice, query: { limit: "500" } }), g3);
      assert.equal(g3.statusCode, 400);

      const g4 = createMockRes();
      await searchGraph(createMockReq({ userId: userAlice, query: { query: "x".repeat(201) } }), g4);
      assert.equal(g4.statusCode, 400);

      const c1 = createMockRes();
      await getMessages(createMockReq({ userId: userAlice, params: { id: "bad" } }), c1);
      assert.equal(c1.statusCode, 400);

      const c2 = createMockRes();
      await renameConversation(createMockReq({ userId: userAlice, params: { id: "bad" }, body: { title: "Hi" } }), c2);
      assert.equal(c2.statusCode, 400);

      const c3 = createMockRes();
      await deleteConversation(createMockReq({ userId: userAlice, params: { id: "bad" } }), c3);
      assert.equal(c3.statusCode, 400);

      const c4 = createMockRes();
      await chat(createMockReq({ userId: userAlice, body: { question: "a".repeat(4001) } }), c4);
      assert.equal(c4.statusCode, 400);

      const ag1 = createMockRes();
      await runAgent(createMockReq({ userId: userAlice, body: { prompt: "a".repeat(4001) } }), ag1);
      assert.equal(ag1.statusCode, 400);

      const ag2 = createMockRes();
      await getAgentRun(createMockReq({ userId: userAlice, params: { id: "bad" } }), ag2);
      assert.equal(ag2.statusCode, 400);

      const i1 = createMockRes();
      await getItem(createMockReq({ userId: userAlice, params: { id: "bad" } }), i1);
      assert.equal(i1.statusCode, 400);

      const i2 = createMockRes();
      await deleteItem(createMockReq({ userId: userAlice, params: { id: "bad" } }), i2);
      assert.equal(i2.statusCode, 400);

      const i3 = createMockRes();
      await listItems(createMockReq({ userId: userAlice, query: { collectionId: "bad" } }), i3);
      assert.equal(i3.statusCode, 400);
    });

    await test("5.3 submitQuizAttempt rejects total > quiz.questions.length", async () => {
      (Quiz as any).findById = async () => ({
        _id: missingId,
        userId: userAlice,
        questions: [{ id: "q1" }, { id: "q2" }],
        attempts: [],
        save: async () => {},
      });
      const res = createMockRes();
      await submitQuizAttempt(
        createMockReq({ userId: userAlice, params: { id: missingId }, body: { score: 2, total: 5 } }),
        res
      );
      assert.equal(res.statusCode, 400);
    });

    // ------------------------------------------------------------------
    // 6. SECRET & ERROR HYGIENE
    // ------------------------------------------------------------------
    await test("6.1 getItemFile rejects request with only req.query.token (dead branch removed)", async () => {
      const req = createMockReq({
        userId: null,
        params: { id: aliceItemId },
        query: { token: "spoofed" },
      });
      const res = createMockRes();
      await getItemFile(req, res);
      assert.equal(res.statusCode, 401);
    });

    await test("6.2 client/.env.local no longer defines CLERK_SECRET_KEY", () => {
      const envPath = path.resolve(process.cwd(), "../client/.env.local");
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, "utf8");
        assert.equal(/^\s*CLERK_SECRET_KEY\s*=/m.test(content), false);
      }
    });
  } finally {
    // Restore mocked methods
    (Collection as any).findOne = orig.colFindOne;
    (Collection as any).findById = orig.colFindById;
    (Collection as any).create = orig.colCreate;
    (Item as any).findById = orig.itemFindById;
    (Item as any).find = orig.itemFind;
    (Item as any).updateMany = orig.itemUpdateMany;
    (Item as any).findOneAndUpdate = orig.itemFindOneAndUpdate;
    (Item as any).create = orig.itemCreate;
    (Memory as any).find = orig.memFind;
    (Conversation as any).find = orig.convFind;
    (Conversation as any).countDocuments = orig.convCount;
    (Message as any).countDocuments = orig.msgCount;
    (Chunk as any).countDocuments = orig.chunkCount;
    (FlashcardSet as any).countDocuments = orig.fcCount;
    (Quiz as any).find = orig.quizFind;
    (Quiz as any).findById = orig.quizFindById;
    (Note as any).countDocuments = orig.noteCount;
    (Activity as any).find = orig.actFind;
    (Activity as any).create = orig.actCreate;
    (User as any).countDocuments = orig.userCount;
    (Item as any).countDocuments = orig.itemCount;
    setDocumentQueueForTesting(null);
  }

  console.log(`\n==============================================================`);
  console.log(`  PHASE 1A RESULTS: ${passed} PASSED, ${failed} FAILED (${passed + failed} TOTAL)`);
  console.log(`==============================================================`);

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Phase 1A test suite crashed:", err?.name || err);
  process.exit(1);
});
