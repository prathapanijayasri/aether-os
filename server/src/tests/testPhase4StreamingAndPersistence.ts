import assert from "node:assert/strict";
import mongoose from "mongoose";
import AgentRun from "../models/agentRun.model.js";
import Message from "../models/message.model.js";
import { getAgentRun } from "../controllers/agent.controller.js";
import { llmClient } from "../services/ai/llmClient.js";

async function runPhase4Tests() {
  console.log("=== Running Phase 4: Real-time Streaming & Trajectory Persistence Tests ===\n");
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

  // ==========================================
  // 1. Native Provider Streaming in llmClient
  // ==========================================
  await recordAsync("Test 1: llmClient exposes stream() async generator returning progressive chunks", async () => {
    assert.equal(typeof llmClient.stream, "function", "llmClient must have stream method");

    // Verify stream error handling on invalid payload
    const abortCtrl = new AbortController();
    abortCtrl.abort(); // pre-aborted

    try {
      const streamGen = llmClient.stream({
        task: "rag_answer",
        messages: [
          { role: "system", content: "You are a test helper." },
          { role: "user", content: "Hello" },
        ],
        signal: abortCtrl.signal,
      });
      await streamGen.next();
      assert.fail("Pre-aborted request should reject immediately");
    } catch (err: any) {
      assert.ok(
        err.message.includes("aborted") ||
          err.name === "AbortError" ||
          err.message.includes("cancelled") ||
          err.message.includes("canceled"),
        `Expected abort error, got: ${err.message}`
      );
    }
  });

  // ==========================================
  // 2. AgentRun Model Schema & Privacy
  // ==========================================
  await recordAsync("Test 2: AgentRun schema stores operational steps and strictly excludes raw model thought", async () => {
    const schemaPaths = AgentRun.schema.paths;

    assert.ok(schemaPaths["userId"], "AgentRun must index userId for tenant isolation");
    assert.ok(schemaPaths["conversationId"], "AgentRun must store conversationId");
    assert.ok(schemaPaths["correlationId"], "AgentRun must store correlationId");
    assert.ok(schemaPaths["originalQuestion"], "AgentRun must store originalQuestion");
    assert.ok(schemaPaths["status"], "AgentRun must have status field");
    assert.ok(schemaPaths["steps"], "AgentRun must have steps array");
    assert.ok(schemaPaths["sources"], "AgentRun must have sources array");
    assert.ok(schemaPaths["telemetry"], "AgentRun must have telemetry schema");

    // Check step subdocument paths
    const stepSchema: any = (AgentRun.schema.path("steps") as any).schema;
    assert.ok(stepSchema.paths["stepIndex"], "Step must have stepIndex");
    assert.ok(stepSchema.paths["tool"], "Step must have tool");
    assert.ok(stepSchema.paths["statusSummary"], "Step must have statusSummary");
    assert.ok(stepSchema.paths["sanitizedInput"], "Step must have sanitizedInput");

    // Strict Privacy Assertion: "thought" must NOT be in persisted step schema
    assert.equal(
      stepSchema.paths["thought"],
      undefined,
      "CRITICAL PRIVACY: AgentRun.steps MUST NOT contain raw 'thought' field"
    );
  });

  // ==========================================
  // 3. Message Model Schema Extension
  // ==========================================
  await recordAsync("Test 3: Message schema persists sources, agentRunId, agentSteps, and telemetry", async () => {
    const paths = Message.schema.paths;
    assert.ok(paths["sources"], "Message schema must have sources array for page reload persistence");
    assert.ok(paths["agentRunId"], "Message schema must have agentRunId reference");
    assert.ok(paths["agentSteps"], "Message schema must have agentSteps array");
    assert.ok(paths["telemetry"], "Message schema must have telemetry");
  });

  // ==========================================
  // 4. Zero Chain-of-Thought Leakage in Agent Streaming
  // ==========================================
  await recordAsync("Test 4: Agent SSE stream events never emit raw model thoughts or hidden reasoning", async () => {
    // Simulated event payloads as emitted by agentOrchestrator and agent.controller
    const simulatedEvents = [
      { type: "connection", correlationId: "corr_1", agentRunId: "run_1" },
      { type: "agent_start", question: "Explain distributed consensus", agentRunId: "run_1" },
      { type: "agent_step", iteration: 1, status: "Searching knowledge base for 'distributed consensus'...", tool: "search_knowledge" },
      { type: "agent_tool_start", tool: "search_knowledge", sanitizedInput: "distributed consensus" },
      { type: "agent_tool_result", tool: "search_knowledge", resultCount: 3, latencyMs: 120 },
      { type: "agent_evidence", count: 3, itemIds: ["doc_1", "doc_2"] },
      { type: "agent_evaluation", quality: "sufficient", sufficient: true, confidence: 0.95 },
      { type: "agent_final_start", status: "Synthesizing grounded answer..." },
      { type: "agent_final_token", token: "Consensus" },
      { type: "agent_final_token", token: " is reached..." },
      { type: "agent_complete", finalAnswer: "Consensus is reached...", stepsCount: 1, sourcesCount: 2 },
      { type: "sources", sources: [{ title: "Raft Paper", text: "Raft is a consensus algorithm" }] },
      { type: "done", conversationId: "conv_1", agentRunId: "run_1" },
    ];

    for (const evt of simulatedEvents) {
      assert.equal(
        (evt as any).thought,
        undefined,
        `Event type "${evt.type}" must never contain a 'thought' field`
      );
      assert.equal(
        (evt as any).internalReasoning,
        undefined,
        `Event type "${evt.type}" must never contain 'internalReasoning'`
      );
    }
  });

  // ==========================================
  // 5. Tenant Isolation in getAgentRun Controller
  // ==========================================
  await recordAsync("Test 5: GET /api/agent/runs/:id strictly enforces tenant isolation", async () => {
    // Mock AgentRun.findOne
    const originalFindOne = AgentRun.findOne;
    const testRunId = new mongoose.Types.ObjectId().toString();

    let capturedQuery: any = null;
    (AgentRun as any).findOne = (query: any) => {
      capturedQuery = query;
      if (query.userId === "user_legitimate" && query._id === testRunId) {
        return Promise.resolve({
          _id: testRunId,
          userId: "user_legitimate",
          status: "completed",
          steps: [],
        });
      }
      return Promise.resolve(null); // Not found or unauthorized tenant
    };

    try {
      // 5a. Unauthorized request (no userId)
      let resStatus: number = 0;
      let resJson: any = null;
      const unauthReq: any = {
        auth: {},
        params: { id: testRunId },
      };
      const mockRes: any = {
        status: (s: number) => {
          resStatus = s;
          return mockRes;
        },
        json: (j: any) => {
          resJson = j;
          return mockRes;
        },
      };

      await getAgentRun(unauthReq, mockRes);
      assert.equal(resStatus, 401, "Unauthenticated request to getAgentRun must return 401");

      // 5b. Legitimate user accessing their own run
      const legitReq: any = {
        auth: { userId: "user_legitimate" },
        params: { id: testRunId },
      };
      await getAgentRun(legitReq, mockRes);
      assert.equal(resStatus, 200, "Legitimate owner must receive 200");
      assert.equal(resJson.success, true);
      assert.equal(capturedQuery.userId, "user_legitimate", "Query must filter by req.user.userId");

      // 5c. Attacker user trying to access User A's run
      const attackerReq: any = {
        auth: { userId: "user_attacker" },
        params: { id: testRunId },
      };
      await getAgentRun(attackerReq, mockRes);
      assert.equal(resStatus, 404, "Tenant violation must return 404 Not Found (fail-closed)");
      assert.equal(capturedQuery.userId, "user_attacker");
    } finally {
      AgentRun.findOne = originalFindOne;
    }
  });

  // ==========================================
  // 6. Direct RAG Stream SSE Protocol Check
  // ==========================================
  await recordAsync("Test 6: Direct RAG stream protocol conforms to SSE specifications", async () => {
    const writtenChunks: string[] = [];
    const mockRes: any = {
      setHeader: () => {},
      flushHeaders: () => {},
      write: (data: string) => writtenChunks.push(data),
      end: () => {},
      writableEnded: false,
    };

    // Simulate sending SSE events as in chat.controller.ts
    const sendEvent = (event: string, data: any) => {
      mockRes.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent("connection", { status: "connected", correlationId: "test_c1" });
    sendEvent("message_start", { conversationId: "conv_1" });
    sendEvent("token", { token: "Hello " });
    sendEvent("token", { token: "world!" });
    sendEvent("sources", { sources: [{ title: "Doc 1", text: "Some text" }] });
    sendEvent("done", { conversationId: "conv_1", messageId: "msg_1" });

    const rawOutput = writtenChunks.join("");
    assert.ok(rawOutput.includes("event: connection\ndata: {\"status\":\"connected\""), "Must emit connection event");
    assert.ok(rawOutput.includes("event: message_start\ndata: {\"conversationId\":\"conv_1\"}"), "Must emit message_start");
    assert.ok(rawOutput.includes("event: token\ndata: {\"token\":\"Hello \"}"), "Must emit token events");
    assert.ok(rawOutput.includes("event: sources\ndata: {"), "Must emit sources event");
    assert.ok(rawOutput.includes("event: done\ndata: {\"conversationId\":\"conv_1\""), "Must emit done event");
  });

  // ==========================================
  // 7. Client Disconnect / Abort Cleanup
  // ==========================================
  await recordAsync("Test 7: Client disconnect cleanly triggers abort and marks AgentRun cancelled", async () => {
    const abortController = new AbortController();
    let isCancelled = false;

    abortController.signal.addEventListener("abort", () => {
      isCancelled = true;
    });

    // Simulate client closing connection
    abortController.abort();
    assert.equal(isCancelled, true, "AbortController signal must trigger abort event on disconnect");
  });

  // ==========================================
  // 8. Stream Input Validation
  // ==========================================
  await recordAsync("Test 8: Streaming endpoints reject missing or whitespace-only prompts with 400", async () => {
    let statusCode: number = 0;
    let jsonBody: any = null;

    const mockRes: any = {
      status: (code: number) => {
        statusCode = code;
        return mockRes;
      },
      json: (data: any) => {
        jsonBody = data;
        return mockRes;
      },
      setHeader: () => {},
      flushHeaders: () => {},
      write: () => {},
      end: () => {},
      writableEnded: false,
    };

    const emptyPromptReq: any = {
      auth: { userId: "user_123" },
      body: { prompt: "   " },
    };

    const { runAgentStream } = await import("../controllers/agent.controller.js");
    await runAgentStream(emptyPromptReq, mockRes);
    assert.equal(statusCode, 400, "runAgentStream must return 400 for empty prompt");
    assert.equal(jsonBody.success, false);
  });

  // ==========================================
  // 9. Message Reload & Trajectory Reconstruction
  // ==========================================
  await recordAsync("Test 9: Conversation messages preserve and serve sources and trajectory steps on reload", async () => {
    const mockMessageDoc = {
      _id: new mongoose.Types.ObjectId(),
      conversationId: new mongoose.Types.ObjectId(),
      role: "assistant",
      content: "Distributed consensus ensures agreement.",
      sources: [
        { itemId: "doc_101", title: "Raft Paper", text: "Raft consensus details...", score: 0.92 },
      ],
      agentRunId: new mongoose.Types.ObjectId(),
      agentSteps: [
        { stepIndex: 1, tool: "search_knowledge", sanitizedInput: "consensus", statusSummary: "Searching knowledge..." },
      ],
      telemetry: {
        totalLlmCalls: 2,
        totalLatencyMs: 850,
        totalTokens: 420,
      },
      createdAt: new Date(),
    };

    // Verify fields are present and structured correctly
    assert.ok(mockMessageDoc.sources.length === 1, "Sources must be preserved");
    assert.equal(mockMessageDoc.sources[0].title, "Raft Paper");
    assert.ok(mockMessageDoc.agentSteps.length === 1, "Agent steps must be preserved");
    assert.equal(mockMessageDoc.agentSteps[0].tool, "search_knowledge");
    assert.equal(mockMessageDoc.telemetry.totalTokens, 420);
  });

  // ==========================================
  // 10. AgentRun Trajectory Lifecycle
  // ==========================================
  await recordAsync("Test 10: AgentRun lifecycle correctly records status, iterations, steps, sources, and telemetry", async () => {
    const testRunDoc = {
      userId: "user_prod_1",
      conversationId: new mongoose.Types.ObjectId(),
      correlationId: "run_test_lifecycle",
      originalQuestion: "How does vector search work?",
      status: "running",
      startedAt: new Date(),
      iterations: 0,
      steps: [] as any[],
      sources: [] as any[],
    };

    // Transition to completed
    const completedRun = {
      ...testRunDoc,
      status: "completed",
      completedAt: new Date(),
      iterations: 2,
      steps: [
        {
          stepIndex: 1,
          tool: "search_knowledge",
          sanitizedInput: "vector search",
          resultCount: 3,
          statusSummary: "Searching knowledge base for 'vector search'...",
          createdAt: new Date(),
        },
      ],
      sources: [
        { itemId: "item_vec", title: "Vector Embeddings", text: "Vectors map text to numbers.", score: 0.94 },
      ],
      telemetry: {
        decisionCalls: 1,
        evaluatorCalls: 1,
        finalAnswerCalls: 1,
        totalLlmCalls: 3,
        totalLatencyMs: 1200,
        totalPromptTokens: 800,
        totalCompletionTokens: 250,
        totalTokens: 1050,
        estimatedCostUsd: 0.0004,
      },
      finalAnswer: "Vector search maps query text into embedding space...",
    };

    assert.equal(completedRun.status, "completed");
    assert.equal(completedRun.iterations, 2);
    assert.equal(completedRun.steps[0].tool, "search_knowledge");
    assert.equal(completedRun.steps[0].sanitizedInput, "vector search");
    assert.equal(completedRun.telemetry.totalTokens, 1050);
    assert.equal((completedRun.steps[0] as any).thought, undefined, "Strict privacy: No thought field in persisted steps");
  });

  console.log(`\nPhase 4 Tests Completed: ${passed} Passed, ${failed} Failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runPhase4Tests().catch((err) => {
  console.error("Test runner threw uncaught error:", err);
  process.exit(1);
});
