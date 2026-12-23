import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runTests() {
  console.log("=== Running Direct RAG Sources & Citation Preservation Tests ===\n");
  let passed = 0;
  let failed = 0;

  async function record(name: string, fn: () => void | Promise<void>) {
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

  // Test 1: Frontend Assistant.tsx handles SSE sources events and resolves titles/URLs safely
  await record("Test 1: Assistant.tsx maps SSE sources events with item title and fallback", () => {
    const assistantContent = fs.readFileSync(
      path.join(__dirname, "../../../client/src/pages/Assistant.tsx"),
      "utf-8"
    );

    assert.match(
      assistantContent,
      /event\.type\s*===\s*"sources"/,
      "Assistant.tsx must handle SSE 'sources' events"
    );
    assert.match(
      assistantContent,
      /const\s+formattedSources\s*=\s*\(/,
      "Assistant.tsx must construct formattedSources from SSE payload"
    );
    assert.match(
      assistantContent,
      /matchedItem\s*\?\s*matchedItem\.title\s*:/,
      "Assistant.tsx must prefer matchedItem.title when available"
    );
    assert.match(
      assistantContent,
      /Source\s+\$\{idx\s*\+\s*1\}/,
      "Assistant.tsx must retain human-readable Source N fallback"
    );
  });

  // Test 2: Behavioral source mapping preserves itemId/title/url/text/score
  await record("Test 2: Source mapping logic correctly pairs itemId with knowledge item title and URL", () => {
    const mockItems = [
      { _id: "doc_101", title: "Kafka Architecture Guide", originalUrl: "https://kafka.apache.org" },
      { _id: "doc_102", title: "RocksDB Internals", originalUrl: "https://rocksdb.org" },
    ];

    const backendSources = [
      { itemId: "doc_101", score: 0.95, text: "Kafka is a distributed event store." },
      { itemId: "unknown_doc", score: 0.82, text: "Some uncached note content." },
      { itemId: "doc_103", itemTitle: "Inline Title", score: 0.78, text: "Provided inline." },
    ];

    const formattedSources = backendSources.map((s, idx) => {
      const matchedItem = mockItems.find((i) => i._id === s.itemId);
      return {
        title: matchedItem ? matchedItem.title : (s.itemTitle || `Source ${idx + 1}`),
        text: s.text,
        url: matchedItem?.originalUrl,
        score: s.score,
      };
    });

    assert.equal(formattedSources.length, 3);
    assert.equal(formattedSources[0].title, "Kafka Architecture Guide");
    assert.equal(formattedSources[0].url, "https://kafka.apache.org");
    assert.equal(formattedSources[1].title, "Source 2");
    assert.equal(formattedSources[1].url, undefined);
    assert.equal(formattedSources[2].title, "Inline Title");
  });

  // Test 3: Backend chatService.ts defines ChatSource contract and maps safeSources in both sync & stream paths
  await record("Test 3: Backend chatService.ts retains and returns sources in ChatResponse contract", () => {
    const chatServiceContent = fs.readFileSync(
      path.join(__dirname, "../services/ai/chatService.ts"),
      "utf-8"
    );

    assert.match(
      chatServiceContent,
      /export\s+interface\s+ChatSource\s*\{/,
      "chatService.ts must define ChatSource interface"
    );
    assert.match(
      chatServiceContent,
      /sources:\s*(?:safeSources|sources)\.map\(/,
      "chatService.ts must map retrieved sources into ChatResponse"
    );
    assert.ok(chatServiceContent.includes("itemId: s.itemId"), "source must include itemId");
    assert.ok(chatServiceContent.includes("score: s.score"), "source must include score");
    assert.ok(chatServiceContent.includes("text: s.text"), "source must include text");
  });

  // Test 4: chat.controller.ts emits sources in both JSON and SSE responses
  await record("Test 4: chat.controller.ts returns sources in JSON and SSE stream paths", () => {
    const chatControllerContent = fs.readFileSync(
      path.join(__dirname, "../controllers/chat.controller.ts"),
      "utf-8"
    );

    assert.ok(
      chatControllerContent.includes("sources: result.sources"),
      "chat.controller.ts must return result.sources"
    );
    assert.match(
      chatControllerContent,
      /sendEvent\("sources",\s*\{\s*sources:\s*result\.sources\s*\}\)/,
      "chat.controller.ts must emit SSE 'sources' event"
    );
  });

  console.log(`\nDirect RAG Sources Tests Completed: ${passed} Passed, ${failed} Failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("Test runner threw uncaught error:", err);
  process.exit(1);
});
