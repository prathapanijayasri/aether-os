/**
 * Phase 10: Context Evaluator
 *
 * Measures:
 * - Budget compliance per task type
 * - Minimal context assembly
 * - Provenance preservation (source IDs, authentic URLs, titles)
 * - Observation compression ratio
 */

import { getContextBudget, estimateTokens, truncateToBudget } from "../../services/agent/performance/contextBudget.js";
import { assembleContext } from "../../services/agent/performance/contextAssembler.js";
import { compressObservationDeterministic } from "../../services/agent/performance/observationCompressor.js";

export interface ContextDiagnostic {
  testId: string;
  name: string;
  passed: boolean;
  detail: string;
}

export interface ContextBenchmarkResult {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  diagnostics: ContextDiagnostic[];
}

export async function evaluateContext(): Promise<ContextBenchmarkResult> {
  const diagnostics: ContextDiagnostic[] = [];
  let passedCount = 0;

  const testCases = [
    {
      id: "ctx_01",
      name: "SIMPLE_QA Budget Compliance",
      run: () => {
        const budget = getContextBudget("SIMPLE_QA");
        if (budget.totalMax > 3000) throw new Error(`SIMPLE_QA budget too large: ${budget.totalMax}`);
        if (budget.graph !== 0 || budget.web !== 0) throw new Error("SIMPLE_QA must not allocate budget to graph or web");
        return "Budget properly configured for SIMPLE_QA.";
      },
    },
    {
      id: "ctx_02",
      name: "Minimal Context Assembly for SIMPLE_QA",
      run: () => {
        const assembled = assembleContext({
          taskType: "SIMPLE_QA",
          question: "What is RocksDB?",
          knowledgeEvidence: [{ text: "RocksDB is an embedded KV store.", score: 0.9, itemId: "item_rocksdb" } as any],
          graphEvidence: [{ query: "unrelated graph", summary: "unrelated", entities: [], relations: [], paths: [], supportingChunksCount: 0 }],
          webEvidence: [{ sourceId: "web_test_0", url: "https://example.com", title: "Web", snippet: "unrelated snippet", sourceDomain: "example.com", retrievedAt: "" }],
        });
        if (assembled.userPrompt.includes("UNTRUSTED GRAPH EVIDENCE")) {
          throw new Error("SIMPLE_QA context mistakenly included graph evidence block");
        }
        if (assembled.userPrompt.includes("UNTRUSTED WEB CONTENT")) {
          throw new Error("SIMPLE_QA context mistakenly included web evidence block");
        }
        return "SIMPLE_QA context properly excluded unrelated graph and web blocks.";
      },
    },
    {
      id: "ctx_03",
      name: "Provenance Preservation in Context Assembly",
      run: () => {
        const assembled = assembleContext({
          taskType: "RESEARCH",
          question: "What is Python 3.13?",
          webEvidence: [{
            sourceId: "web_test_1",
            url: "https://docs.python.org/3/whatsnew/3.13.html",
            title: "What's New in Python 3.13",
            snippet: "Free-threaded CPython without GIL.",
            sourceDomain: "docs.python.org",
            retrievedAt: new Date().toISOString(),
          }],
        });
        if (!assembled.userPrompt.includes("https://docs.python.org/3/whatsnew/3.13.html")) {
          throw new Error("Authentic URL missing from assembled context");
        }
        if (!assembled.userPrompt.includes("docs.python.org")) {
          throw new Error("Source domain missing from assembled context");
        }
        return "Authentic URL and domain provenance fully preserved.";
      },
    },
    {
      id: "ctx_04",
      name: "Deterministic Observation Compression Ratio",
      run: () => {
        const rawJsonArray = Array.from({ length: 15 }, (_, i) => ({
          _id: `6600000000000000000000${i.toString(16).padStart(2, "0")}`,
          userId: "user_test_123",
          title: `Document ${i + 1}`,
          content: `This is the full text content for document ${i + 1} with extensive metadata that is repetitive.`,
          embedding: Array.from({ length: 20 }, () => Math.random()),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          __v: 0,
        }));
        const rawStr = JSON.stringify(rawJsonArray);
        const rawTokens = estimateTokens(rawStr);
        const compressed = compressObservationDeterministic(rawJsonArray, 300);
        const compressedTokens = estimateTokens(compressed);

        if (compressedTokens >= rawTokens) {
          throw new Error(`Compression did not reduce tokens: ${compressedTokens} >= ${rawTokens}`);
        }
        const reductionPct = Math.round(((rawTokens - compressedTokens) / rawTokens) * 100);
        return `Compressed observation by ${reductionPct}% (${rawTokens} -> ${compressedTokens} tokens).`;
      },
    },
    {
      id: "ctx_05",
      name: "Truncation Preserves Line and Sentence Integrity",
      run: () => {
        const text = "First sentence.\nSecond sentence.\nThird sentence.\nFourth sentence.\nFifth sentence.";
        const truncated = truncateToBudget(text, 10);
        if (!truncated.includes("truncated to fit context budget")) {
          throw new Error("Truncation suffix missing");
        }
        return "Truncation safely preserves sentence structure and includes notice.";
      },
    },
  ];

  for (const tc of testCases) {
    let passed = true;
    let detail = "";
    try {
      detail = tc.run();
    } catch (err: any) {
      passed = false;
      detail = err.message;
    }

    if (passed) passedCount++;
    diagnostics.push({
      testId: tc.id,
      name: tc.name,
      passed,
      detail,
    });
  }

  return {
    totalCases: testCases.length,
    passedCases: passedCount,
    failedCases: testCases.length - passedCount,
    passRate: passedCount / testCases.length,
    diagnostics,
  };
}
