import "dotenv/config";
import assert from "node:assert/strict";
import dbConnect from "../config/db.js";
import { llmClient } from "../services/ai/llmClient.js";
import AgentRun, {
  transitionAgentRunStatus,
  recoverStaleAgentRuns,
  findActiveAgentRun,
} from "../models/agentRun.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";

async function runLiveTest() {
  console.log("================================================================================");
  console.log("   PHASE 4.5: LIVE END-TO-END SYSTEM INTEGRATION PROBE");
  console.log("================================================================================\n");

  await dbConnect();

  const testUserId = `test_live_${Date.now()}`;
  const correlationId = `live_probe_${Date.now()}`;

  // 1. Test live streaming with cancellation
  console.log("[Probe 1] Live LLM Stream with Client Cancellation...");
  const abortCtrl = new AbortController();
  const stream = llmClient.stream({
    task: "rag_answer",
    messages: [
      { role: "system", content: "You are an assistant. Write a 50-word answer." },
      { role: "user", content: "Explain why reliable systems prevent data corruption." },
    ],
    maxTokens: 100,
    signal: abortCtrl.signal,
  });

  let receivedTokens = 0;
  let abortedCleanly = false;

  try {
    for await (const chunk of stream) {
      if (chunk.type === "token" && chunk.token) {
        receivedTokens++;
        process.stdout.write(chunk.token);
        // Abort after receiving 3 tokens
        if (receivedTokens >= 3) {
          console.log("\n[Probe 1: Action] Triggering AbortController mid-stream...");
          abortCtrl.abort();
        }
      }
    }
  } catch (err: any) {
    if (err.code === "CLIENT_ABORTED" || err.name === "AbortError" || abortCtrl.signal.aborted) {
      abortedCleanly = true;
      console.log(`[Probe 1: Verified] Stream aborted cleanly after receiving ${receivedTokens} tokens.`);
    } else {
      throw err;
    }
  }

  assert.ok(abortedCleanly, "Probe 1: Stream must abort cleanly without hanging or crashing");

  // 2. Test AgentRun Lifecycle & Atomic CAS status transition
  console.log("\n[Probe 2] AgentRun Atomic CAS Transitions...");
  const conv = await Conversation.create({
    userId: testUserId,
    title: "Phase 4.5 Live Test Conversation",
  });

  const run = await AgentRun.create({
    userId: testUserId,
    conversationId: conv._id,
    correlationId,
    originalQuestion: "Test live trajectory persistence",
    status: "running",
    startedAt: new Date(),
  });

  // Verify active run detection prevents duplicates
  const active = await findActiveAgentRun(testUserId, conv._id);
  assert.ok(active, "Active run must be found");
  assert.equal(active?._id.toString(), run._id.toString());
  console.log(`[Probe 2: Verified] Active run detected: ${active._id}`);

  // Transition to completed
  const completed = await transitionAgentRunStatus(run._id, "running", "completed", {
    completedAt: new Date(),
    iterations: 1,
    steps: [
      {
        stepIndex: 1,
        tool: "search_knowledge",
        sanitizedInput: "reliability architecture",
        resultCount: 2,
        statusSummary: "Retrieved 2 documents.",
        createdAt: new Date(),
      },
    ],
    sources: [{ title: "Reliability Guide", text: "Atomic CAS prevents race conditions.", score: 0.98 }],
    finalAnswer: "Atomic CAS operations ensure consistent state transitions.",
  });

  assert.ok(completed, "Transition to completed must succeed");
  assert.equal(completed.status, "completed");

  // Try late cancellation (must be rejected by CAS)
  const rejectedCancel = await transitionAgentRunStatus(run._id, "running", "cancelled", {
    error: "Late client disconnect",
  });
  assert.equal(rejectedCancel, null, "Late cancellation on completed run must return null");

  const finalCheck = await AgentRun.findById(run._id);
  assert.equal(finalCheck?.status, "completed", "Terminal status must remain 'completed'");
  console.log("[Probe 2: Verified] CAS terminal state immutability confirmed.");

  // 3. Test Message Reload with Partial Tokens
  console.log("\n[Probe 3] Partial Message Reload Verification...");
  const partialMsg = await Message.create({
    conversationId: conv._id,
    role: "assistant",
    content: "Partial response before client disconnect...",
    agentRunId: run._id,
    sources: [{ title: "Reliability Guide", text: "Partial evidence text." }],
  });

  const reloadedMsg = await Message.findById(partialMsg._id);
  assert.ok(reloadedMsg, "Message must reload from database");
  assert.equal(reloadedMsg.content, "Partial response before client disconnect...");
  assert.equal(reloadedMsg.agentRunId?.toString(), run._id.toString());
  console.log(`[Probe 3: Verified] Message reloaded with partial content: "${reloadedMsg.content}"`);

  // 4. Stale Run Recovery
  console.log("\n[Probe 4] Stale Run Recovery Verification...");
  const stale = await AgentRun.create({
    userId: testUserId,
    correlationId: `stale_${Date.now()}`,
    originalQuestion: "Stale job",
    status: "running",
    startedAt: new Date(Date.now() - 600000),
  });
  await AgentRun.collection.updateOne({ _id: stale._id }, { $set: { updatedAt: new Date(Date.now() - 600000) } });

  const recovered = await recoverStaleAgentRuns(300000);
  assert.ok(recovered >= 1, "Must recover stale run");
  const checkStale = await AgentRun.findById(stale._id);
  assert.equal(checkStale?.status, "failed");
  console.log(`[Probe 4: Verified] Stale run recovered: status='${checkStale?.status}', error='${checkStale?.error}'`);

  // Cleanup
  await Message.deleteMany({ conversationId: conv._id });
  await Conversation.findByIdAndDelete(conv._id);
  await AgentRun.findByIdAndDelete(run._id);
  await AgentRun.findByIdAndDelete(stale._id);

  console.log("\n================================================================================");
  console.log("   ALL PHASE 4.5 LIVE INTEGRATION PROBES PASSED!");
  console.log("================================================================================\n");
}

runLiveTest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Live test failed:", err);
    process.exit(1);
  });
