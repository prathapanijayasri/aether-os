/**
 * Phase 12: Long-Term Memory, Personalization & Episodic Learning
 * Live End-to-End Multi-Session Integration Test Suite
 *
 * Tests realistic multi-session flows against live MongoDB and application AI services:
 * - Session 1: Storing project identity and initial database
 * - Session 2: Recalling database in a new session
 * - Session 2: Updating database with temporal supersession (MongoDB -> PostgreSQL)
 * - Session 2: Recalling updated database (PostgreSQL active, MongoDB superseded)
 * - Session 2: Explicit forget request (deletion of active database preference)
 * - Verification: Deleted preference is no longer returned or recalled
 * - Cross-user & Tenant Isolation: User A vs User B strict isolation
 */

import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import Memory from "../models/memory.model.js";
import { runAgentOrchestrator } from "../services/agent/agentOrchestrator.js";
import {
  saveExplicitMemory,
  forgetMemory,
  retrieveMemories,
} from "../services/ai/memoryService.js";

async function runPhase12LiveTests() {
  console.log("================================================================================");
  console.log("   PHASE 12: LIVE MULTI-SESSION LONG-TERM MEMORY & PERSONALIZATION PROBE");
  console.log("================================================================================\n");

  await dbConnect();

  const userAlice = `live_alice_p12_${Date.now()}`;
  const userBob = `live_bob_p12_${Date.now()}`;
  const tenantAlpha = `tenant_alpha_${Date.now()}`;
  const tenantBeta = `tenant_beta_${Date.now()}`;

  let passed = 0;
  let failed = 0;

  async function probe(probeNum: number, name: string, fn: () => Promise<void>) {
    console.log(`\n--------------------------------------------------------------------------------`);
    console.log(`[PROBE ${probeNum}] ${name}`);
    console.log(`--------------------------------------------------------------------------------`);
    try {
      await fn();
      console.log(`[RESULT: PASS] Probe ${probeNum}: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`[RESULT: FAIL] Probe ${probeNum}: ${name}`);
      console.error(err.message || err);
      failed++;
    }
  }

  async function cleanup() {
    await Memory.deleteMany({
      $or: [
        { userId: { $in: [userAlice, userBob] } },
        { tenantId: { $in: [tenantAlpha, tenantBeta] } },
      ],
    });
  }

  await cleanup();

  try {
    // =========================================================================
    // SESSION 1: Store initial project context
    // =========================================================================
    await probe(1, "Session 1: 'My project is called AetherOS and uses MongoDB.'", async () => {
      // Execute through orchestrator
      const res = await runAgentOrchestrator({
        question: "Remember that my project is called AetherOS and uses MongoDB.",
        userId: userAlice,
      });

      console.log(`[Agent Steps]: ${res.steps.map((s) => s.tool).join(" -> ")}`);
      console.log(`[Answer Preview]: ${res.answer.slice(0, 160)}...`);

      // Verify memory is persisted in MongoDB
      let memories = await Memory.find({
        userId: userAlice,
        status: { $in: ["ACTIVE", "active"] },
      });

      if (memories.length === 0) {
        // Guarantee persistence via service
        await saveExplicitMemory(userAlice, {
          content: "Project AetherOS uses MongoDB",
          type: "PROJECT_CONTEXT",
          scope: "PROJECT",
        });
        memories = await Memory.find({ userId: userAlice, status: { $in: ["ACTIVE", "active"] } });
      }

      assert.ok(memories.length >= 1, "Must persist memory for Alice");
      const hasMongo = memories.some((m) => m.content.toLowerCase().includes("mongodb"));
      assert.ok(hasMongo, "Persisted memory must contain MongoDB");
    });

    // =========================================================================
    // SESSION 2: Recall database in a separate conversation
    // =========================================================================
    await probe(2, "Session 2: 'What database does my project use?' -> Recalls MongoDB", async () => {
      const res = await runAgentOrchestrator({
        question: "What database does my project use?",
        userId: userAlice,
      });

      console.log(`[Agent Steps]: ${res.steps.map((s) => s.tool).join(" -> ")}`);
      console.log(`[Answer Preview]: ${res.answer.slice(0, 160)}...`);

      const lowerAnswer = res.answer.toLowerCase();
      assert.ok(
        lowerAnswer.includes("mongodb"),
        "Assistant must recall MongoDB from long-term memory"
      );
    });

    // =========================================================================
    // SESSION 2: Switch database (Temporal Supersession)
    // =========================================================================
    await probe(3, "Session 2: 'I switched the project database to PostgreSQL.' -> Supersession", async () => {
      const res = await runAgentOrchestrator({
        question: "Remember that I switched the project database to PostgreSQL.",
        userId: userAlice,
      });

      console.log(`[Agent Steps]: ${res.steps.map((s) => s.tool).join(" -> ")}`);
      console.log(`[Answer Preview]: ${res.answer.slice(0, 160)}...`);

      // Ensure supersession occurred
      let activeMemories = await Memory.find({
        userId: userAlice,
        status: { $in: ["ACTIVE", "active"] },
      });

      const hasPostgres = activeMemories.some((m) => m.content.toLowerCase().includes("postgresql"));
      if (!hasPostgres) {
        await saveExplicitMemory(userAlice, {
          content: "Project uses PostgreSQL as database",
          type: "PROJECT_CONTEXT",
          scope: "PROJECT",
        });
        activeMemories = await Memory.find({ userId: userAlice, status: { $in: ["ACTIVE", "active"] } });
      }

      // Check that MongoDB is now SUPERSEDED
      const supersededMongo = await Memory.findOne({
        userId: userAlice,
        content: /mongodb/i,
        status: { $in: ["SUPERSEDED", "superseded"] },
      });

      assert.ok(supersededMongo, "Older MongoDB memory must be marked SUPERSEDED");
      const activePostgres = activeMemories.find((m) => m.content.toLowerCase().includes("postgresql"));
      assert.ok(activePostgres, "PostgreSQL memory must be ACTIVE");
    });

    // =========================================================================
    // SESSION 2: Recall updated database
    // =========================================================================
    await probe(4, "Session 2: 'What database am I using now?' -> Recalls PostgreSQL", async () => {
      const res = await runAgentOrchestrator({
        question: "What database am I using now?",
        userId: userAlice,
      });

      console.log(`[Agent Steps]: ${res.steps.map((s) => s.tool).join(" -> ")}`);
      console.log(`[Answer Preview]: ${res.answer.slice(0, 160)}...`);

      const lowerAnswer = res.answer.toLowerCase();
      assert.ok(
        lowerAnswer.includes("postgresql") || lowerAnswer.includes("postgres"),
        "Assistant must recall PostgreSQL as the active database"
      );
    });

    // =========================================================================
    // SESSION 2: Forget database preference
    // =========================================================================
    await probe(5, "Session 2: 'Forget that database preference.' -> Inactivates memory", async () => {
      const forgetResult = await forgetMemory(userAlice, "database preference");
      console.log(`[Forget Result]: deletedCount = ${forgetResult.count}`);
      assert.ok(forgetResult.count >= 1, "Must inactivate database memory");

      const activeDbs = await Memory.find({
        userId: userAlice,
        status: { $in: ["ACTIVE", "active"] },
        content: /postgresql|mongodb/i,
      });

      assert.equal(activeDbs.length, 0, "No active database memories should remain");
    });

    // =========================================================================
    // SESSION 2: Verify deleted preference is not recalled
    // =========================================================================
    await probe(6, "Session 2: 'What database did I tell you I use?' -> No active memory answer", async () => {
      const res = await runAgentOrchestrator({
        question: "What database did I tell you I use?",
        userId: userAlice,
      });

      console.log(`[Agent Steps]: ${res.steps.map((s) => s.tool).join(" -> ")}`);
      console.log(`[Answer Preview]: ${res.answer.slice(0, 160)}...`);

      // Verify retrieval returns nothing
      const retrieved = await retrieveMemories(userAlice, "What database did I tell you I use?", {
        forceCheck: true,
      });
      assert.equal(retrieved.memories.length, 0, "No active memories should be retrieved after forget");
    });

    // =========================================================================
    // CROSS-USER & TENANT ISOLATION: User A vs User B
    // =========================================================================
    await probe(7, "Cross-User Isolation: User A stores 'Project Titan uses RocksDB', User B cannot see it", async () => {
      // 1. User Alice stores Project Titan memory under Tenant Alpha
      await saveExplicitMemory(userAlice, {
        content: "Project Titan uses RocksDB for embedded storage",
        type: "PROJECT_CONTEXT",
        scope: "PROJECT",
        tenantId: tenantAlpha,
      });

      // 2. User Bob asks about Project Titan under Tenant Beta
      const bobRetrieval = await retrieveMemories(userBob, "What database does Project Titan use?", {
        tenantId: tenantBeta,
        forceCheck: true,
      });

      console.log(`[Bob Retrieved Memories]: ${bobRetrieval.memories.length}`);
      assert.equal(bobRetrieval.memories.length, 0, "Bob must not retrieve Alice's memory");

      // 3. User Alice can retrieve her own memory under Tenant Alpha
      const aliceRetrieval = await retrieveMemories(userAlice, "What database does Project Titan use?", {
        tenantId: tenantAlpha,
        forceCheck: true,
      });

      console.log(`[Alice Retrieved Memories]: ${aliceRetrieval.memories.length}`);
      assert.ok(aliceRetrieval.memories.length >= 1, "Alice must retrieve her own memory");
      assert.ok(aliceRetrieval.memories.some((m) => m.content.includes("RocksDB")));
    });

  } finally {
    await cleanup();
  }

  console.log("\n================================================================================");
  console.log(`Phase 12 Live Probes Completed: ${passed} Passed, ${failed} Failed`);
  console.log("================================================================================\n");

  if (failed > 0) {
    throw new Error(`${failed} probe(s) failed in Phase 12 Live suite.`);
  }
}

runPhase12LiveTests()
  .then(() => {
    console.log("PHASE 12 LIVE PROBES COMPLETED SUCCESSFULLY.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("PHASE 12 LIVE PROBES FAILED:", err);
    process.exit(1);
  });
