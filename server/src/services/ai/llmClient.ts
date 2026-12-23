import axios from "axios";
import { performance } from "node:perf_hooks";
import {
  LLM_FAST_MODEL,
  LLM_CAPABLE_MODEL,
  LLM_JUDGE_MODEL,
  LLM_DEFAULT_TIMEOUT_MS,
  LLM_INPUT_COST_PER_1M,
  LLM_OUTPUT_COST_PER_1M,
} from "../../config/groq.js";
import { safeParseJson } from "../../utils/jsonParser.js";
import { AIError, classifyError } from "../../utils/aiError.js";
import { logAIEvent } from "../../utils/aiLogger.js";

export type LLMTask =
  | "query_rewrite"
  | "agent_decision"
  | "evidence_evaluation"
  | "rag_answer"
  | "agent_final_answer"
  | "study_generation"
  | "summary_generation"
  | "memory_extraction"
  | "web_query_planning"
  | "web_evidence_evaluation"
  | "graph_extraction"
  | "graph_entity_resolution"
  | "agent_task_classification"
  | "agent_planning"
  | "agent_replanning"
  | "observation_compression"
  | "llm_judge";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMRequest {
  task: LLMTask;
  messages: LLMMessage[];
  temperature?: number;
  maxTokens?: number;
  responseFormatJson?: boolean;
  timeoutMs?: number;
  correlationId?: string;
  signal?: AbortSignal;
  promptVersion?: string;
}

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
}

export interface LLMResponse {
  text: string;
  model: string;
  task: LLMTask;
  usage: LLMUsage;
  latencyMs: number;
  attempts: number;
  finishReason?: string;
  correlationId: string;
  timeToFirstTokenMs?: number;
  promptVersion?: string;
}

export interface LLMStreamChunk {
  type: "token" | "usage" | "done";
  token?: string;
  usage?: LLMUsage;
  response?: LLMResponse;
}

export class LLMTimeoutError extends Error {
  constructor(task: LLMTask, timeoutMs: number) {
    super(`[LLM] Task "${task}" timed out after ${timeoutMs}ms.`);
    this.name = "LLMTimeoutError";
  }
}

export class LLMNonRetryableError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(`[LLM] Non-retryable error (${statusCode}): ${message}`);
    this.name = "LLMNonRetryableError";
    this.statusCode = statusCode;
  }
}

/**
 * Deterministically resolves the configured model for a given task.
 */
export function resolveModel(task: LLMTask): string {
  switch (task) {
    case "query_rewrite":
    case "agent_decision":
    case "memory_extraction":
    case "web_query_planning":
    case "graph_extraction":
    case "graph_entity_resolution":
    case "agent_task_classification":
    case "agent_planning":
    case "agent_replanning":
    case "observation_compression":
      return LLM_FAST_MODEL;
    case "evidence_evaluation":
    case "web_evidence_evaluation":
    case "llm_judge":
      return LLM_JUDGE_MODEL;
    case "rag_answer":
    case "agent_final_answer":
    case "study_generation":
    case "summary_generation":
    default:
      return LLM_CAPABLE_MODEL;
  }
}

/**
 * Resolves the bounded timeout for a given task.
 */
export function resolveTimeout(task: LLMTask, overrideMs?: number): number {
  if (typeof overrideMs === "number" && overrideMs > 0) {
    return overrideMs;
  }
  switch (task) {
    case "query_rewrite":
    case "agent_decision":
    case "memory_extraction":
    case "web_query_planning":
    case "graph_entity_resolution":
    case "agent_task_classification":
    case "observation_compression":
      return Math.min(LLM_DEFAULT_TIMEOUT_MS, 15000);
    case "graph_extraction":
    case "agent_planning":
    case "agent_replanning":
      return Math.min(LLM_DEFAULT_TIMEOUT_MS, 20000);
    case "evidence_evaluation":
    case "web_evidence_evaluation":
    case "llm_judge":
      return Math.min(LLM_DEFAULT_TIMEOUT_MS, 25000);
    case "rag_answer":
    case "agent_final_answer":
    case "study_generation":
    case "summary_generation":
    default:
      return LLM_DEFAULT_TIMEOUT_MS;
  }
}

/**
 * Calculates estimated cost in USD based on configured token rates.
 */
export function estimateCost(promptTokens: number, completionTokens: number): number | null {
  if (LLM_INPUT_COST_PER_1M === null || LLM_OUTPUT_COST_PER_1M === null) {
    return null;
  }
  const inputCost = (promptTokens / 1_000_000) * LLM_INPUT_COST_PER_1M;
  const outputCost = (completionTokens / 1_000_000) * LLM_OUTPUT_COST_PER_1M;
  return Number((inputCost + outputCost).toFixed(6));
}

function getApiKey(): string {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not defined in environment variables");
  }
  return apiKey;
}

/**
 * Centralized LLM completion execution with task routing, bounded timeouts,
 * consolidated retry/backoff, and token usage observability.
 */
export async function complete(request: LLMRequest): Promise<LLMResponse> {
  const apiKey = getApiKey();
  const model = resolveModel(request.task);
  const timeoutMs = resolveTimeout(request.task, request.timeoutMs);
  const correlationId =
    request.correlationId || `llm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const url = "https://api.groq.com/openai/v1/chat/completions";
  const payload: any = {
    model,
    messages: request.messages,
    temperature: request.temperature ?? 0.2,
    max_tokens: request.maxTokens ?? 600,
  };

  if (request.responseFormatJson && !model.toLowerCase().includes("qwen")) {
    payload.response_format = { type: "json_object" };
  }

  const startTime = performance.now();
  const maxAttempts = 4;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // CRITICAL: NEVER retry aborted requests
    if (request.signal?.aborted) {
      throw new AIError("CLIENT_ABORTED", "Request aborted by client.", {
        correlationId,
        statusCode: 499,
        retryable: false,
      });
    }

    attempts = attempt;
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        timeout: timeoutMs,
        signal: request.signal,
      });

      const latencyMs = Math.round(performance.now() - startTime);
      const choice = response.data?.choices?.[0];
      const text = choice?.message?.content?.trim() || "";
      const finishReason = choice?.finish_reason;

      const rawUsage = response.data?.usage;
      const promptTokens = typeof rawUsage?.prompt_tokens === "number" ? rawUsage.prompt_tokens : 0;
      const completionTokens =
        typeof rawUsage?.completion_tokens === "number" ? rawUsage.completion_tokens : 0;
      const totalTokens =
        typeof rawUsage?.total_tokens === "number" ? rawUsage.total_tokens : promptTokens + completionTokens;

      const estimatedCostUsd = estimateCost(promptTokens, completionTokens);

      const usage: LLMUsage = {
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd,
      };

      sessionTelemetry.totalCalls += 1;
      sessionTelemetry.totalPromptTokens += promptTokens;
      sessionTelemetry.totalCompletionTokens += completionTokens;
      sessionTelemetry.totalTokens += totalTokens;
      sessionTelemetry.totalLatencyMs += latencyMs;
      sessionTelemetry.latencies.push(latencyMs);
      if (estimatedCostUsd !== null) {
        sessionTelemetry.totalCostUsd += estimatedCostUsd;
      }

      // Structured non-sensitive telemetry logging
      logAIEvent("LLM_CALL", {
        correlationId,
        task: request.task,
        model,
        latencyMs,
        tokens: { prompt: promptTokens, completion: completionTokens, total: totalTokens },
        status: "success",
        promptVersion: request.promptVersion,
      });

      return {
        text,
        model,
        task: request.task,
        usage,
        latencyMs,
        attempts,
        finishReason,
        correlationId,
        promptVersion: request.promptVersion,
      };
    } catch (err: any) {
      // Check immediately for client cancellation - NEVER RETRY
      if (
        request.signal?.aborted ||
        axios.isCancel(err) ||
        err.name === "AbortError" ||
        err.name === "CanceledError" ||
        err.code === "ERR_CANCELED" ||
        err.message?.includes("canceled") ||
        err.message?.includes("aborted")
      ) {
        throw new AIError("CLIENT_ABORTED", "Request aborted by client.", {
          correlationId,
          statusCode: 499,
          retryable: false,
          cause: err,
        });
      }

      const status = err.response?.status;
      const isTimeout = err.code === "ECONNABORTED" || err.message?.includes("timeout");

      // Non-retryable client errors: 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Model Not Found
      if (status && (status === 400 || status === 401 || status === 403 || status === 404)) {
        if (
          status === 400 &&
          payload.response_format &&
          (err.response?.data?.error?.message?.includes("Failed to validate JSON") ||
            err.response?.data?.error?.message?.includes("json"))
        ) {
          console.warn(`[LLM] [${correlationId}] Groq 400 JSON validation error. Retrying without response_format constraint...`);
          delete payload.response_format;
          continue;
        }
        throw new LLMNonRetryableError(
          status,
          err.response?.data?.error?.message || err.message
        );
      }

      // If last attempt reached, fail with normalized typed error
      if (attempt >= maxAttempts) {
        if (isTimeout) {
          throw new LLMTimeoutError(request.task, timeoutMs);
        }
        throw classifyError(err, correlationId);
      }

      // Rate limit backoff (HTTP 429)
      if (status === 429) {
        // Single fallback to configured/verified active Groq fallback model
        const fallbackModel = process.env.GROQ_FALLBACK_MODEL?.trim() || "openai/gpt-oss-20b";
        if (payload.model === "qwen/qwen3.8-27b" && fallbackModel && fallbackModel !== payload.model) {
          console.warn(
            `[LLM] [${correlationId}] [${request.task}] Primary model ${payload.model} hit 429. Falling back to ${fallbackModel}.`
          );
          payload.model = fallbackModel;
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }

        const retryHeader = err.response?.headers?.["retry-after"];
        let waitMs = 3000 * attempt;
        if (retryHeader) {
          const parsed = parseFloat(retryHeader);
          if (!isNaN(parsed) && parsed > 0) {
            waitMs = Math.ceil(parsed * 1000) + 1000;
          }
        } else {
          const match = /try again in ([\d\.]+)s/i.exec(err.response?.data?.error?.message || "");
          if (match && match[1]) {
            waitMs = Math.ceil(parseFloat(match[1]) * 1000) + 1000;
          }
        }

        // Bound backoff to prevent infinite stall
        if (waitMs > 35000) {
          console.warn(
            `[LLM] Groq 429 requested long backoff (${waitMs}ms). Capping backoff to 35000ms.`
          );
          waitMs = 35000;
        }

        console.warn(
          `[LLM] [${correlationId}] [${request.task}] Groq 429 rate limit hit (${payload.model}). Retrying in ${waitMs}ms (attempt ${attempt}/${maxAttempts})...`
        );
        await new Promise((res) => setTimeout(res, waitMs));
        continue;
      }

      // Transient 5xx error or network timeout retry
      if (isTimeout || (status && status >= 500 && status < 600)) {
        const backoffMs = 2000 * attempt;
        console.warn(
          `[LLM] [${correlationId}] [${request.task}] Transient error (${status || err.code}). Retrying in ${backoffMs}ms (attempt ${attempt}/${maxAttempts})...`
        );
        await new Promise((res) => setTimeout(res, backoffMs));
        continue;
      }

      // Any other unexpected error
      throw new Error(
        `[LLM] Request failed for task "${request.task}" (${status || err.code}): ${
          err.response?.data?.error?.message || err.message
        }`
      );
    }
  }

  throw new Error(`[LLM] Failed after ${attempts} attempts`);
}

/**
 * Executes an LLM completion requesting JSON output and validates the parsed structure.
 */
export async function completeJson<T = any>(
  request: LLMRequest
): Promise<{ data: T; response: LLMResponse }> {
  const reqWithJson: LLMRequest = {
    ...request,
    responseFormatJson: true,
  };

  const response = await complete(reqWithJson);
  const data = safeParseJson<T>(response.text);
  return { data, response };
}

/**
 * Executes a streaming LLM completion yielding tokens progressively,
 * capturing time-to-first-token, latency, and exact token usage from Groq.
 */
export async function* stream(
  request: LLMRequest
): AsyncGenerator<LLMStreamChunk, LLMResponse, void> {
  const apiKey = getApiKey();
  const model = resolveModel(request.task);
  const timeoutMs = resolveTimeout(request.task, request.timeoutMs);
  const correlationId =
    request.correlationId || `llm_stream_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const url = "https://api.groq.com/openai/v1/chat/completions";
  const payload: any = {
    model,
    messages: request.messages,
    temperature: request.temperature ?? 0.2,
    max_tokens: request.maxTokens ?? 600,
    stream: true,
    stream_options: { include_usage: true },
  };

  if (request.responseFormatJson && !model.toLowerCase().includes("qwen")) {
    payload.response_format = { type: "json_object" };
  }

  const startTime = performance.now();
  let timeToFirstTokenMs: number | undefined;

  // Early abort check before starting connection
  if (request.signal?.aborted) {
    throw new AIError("CLIENT_ABORTED", "Stream request aborted before initiation.", {
      correlationId,
      statusCode: 499,
      retryable: false,
    });
  }

  const maxAttempts = 4;
  let response: any;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (request.signal?.aborted) {
      throw new AIError("CLIENT_ABORTED", "Stream request aborted before initiation.", {
        correlationId,
        statusCode: 499,
        retryable: false,
      });
    }

    try {
      response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        responseType: "stream",
        timeout: timeoutMs,
        signal: request.signal,
      });
      break;
    } catch (err: any) {
      if (
        request.signal?.aborted ||
        axios.isCancel(err) ||
        err.name === "AbortError" ||
        err.name === "CanceledError" ||
        err.code === "ERR_CANCELED" ||
        err.message?.includes("canceled") ||
        err.message?.includes("aborted")
      ) {
        throw new AIError("CLIENT_ABORTED", "Stream connection aborted by client.", {
          correlationId,
          statusCode: 499,
          retryable: false,
          cause: err,
        });
      }

      const status = err.response?.status;
      const isTimeout = err.code === "ECONNABORTED" || err.message?.includes("timeout");

      if (status && (status === 400 || status === 401 || status === 403 || status === 404)) {
        throw new LLMNonRetryableError(
          status,
          err.response?.data?.error?.message || err.message
        );
      }

      if (attempt >= maxAttempts) {
        if (isTimeout) {
          throw new LLMTimeoutError(request.task, timeoutMs);
        }
        throw new Error(
          `[LLM] Stream connection failed for task "${request.task}": ${
            err.response?.data?.error?.message || err.message
          }`
        );
      }

      // Rate limit backoff (HTTP 429)
      if (status === 429) {
        // Instant model fallback if primary model is rate limited
        // Single fallback to configured/verified active Groq fallback model
        const fallbackModel = process.env.GROQ_FALLBACK_MODEL?.trim() || "openai/gpt-oss-20b";
        if (payload.model === "qwen/qwen3.8-27b" && fallbackModel && fallbackModel !== payload.model) {
          console.warn(
            `[LLM] [${correlationId}] [${request.task}] [stream] Primary model ${payload.model} hit 429. Falling back to ${fallbackModel}.`
          );
          payload.model = fallbackModel;
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }

        const retryHeader = err.response?.headers?.["retry-after"];
        let waitMs = 4000 * attempt;
        if (retryHeader) {
          const parsed = parseFloat(retryHeader);
          if (!isNaN(parsed) && parsed > 0) {
            waitMs = Math.ceil(parsed * 1000) + 1500;
          }
        } else {
          const match = /try again in ([\d\.]+)s/i.exec(err.response?.data?.error?.message || "");
          if (match && match[1]) {
            waitMs = Math.ceil(parseFloat(match[1]) * 1000) + 1500;
          }
        }

        if (waitMs > 35000) {
          waitMs = 35000;
        }

        console.warn(
          `[LLM] [${correlationId}] [${request.task}] [stream] Groq 429 rate limit hit. Retrying in ${waitMs}ms (attempt ${attempt}/${maxAttempts})...`
        );
        await new Promise((res) => setTimeout(res, waitMs));
        continue;
      }

      // Transient 5xx error or network timeout retry
      if (isTimeout || (status && status >= 500 && status < 600)) {
        const backoffMs = 2000 * attempt;
        console.warn(
          `[LLM] [${correlationId}] [${request.task}] [stream] Transient error (${status || err.code}). Retrying in ${backoffMs}ms (attempt ${attempt}/${maxAttempts})...`
        );
        await new Promise((res) => setTimeout(res, backoffMs));
        continue;
      }

      throw new Error(
        `[LLM] Stream connection failed for task "${request.task}": ${
          err.response?.data?.error?.message || err.message
        }`
      );
    }
  }

  let fullText = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let finishReason: string | undefined;
  let buffer = "";
  let seenDone = false;
  let receivedTokens = 0;
  let sawReasoningDelta = false;

  try {
    for await (const chunk of response.data) {
      if (request.signal?.aborted) {
        throw new AIError("CLIENT_ABORTED", "Stream aborted by client signal.", {
          correlationId,
          statusCode: 499,
          retryable: false,
        });
      }

      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;

        if (trimmed === "data: [DONE]") {
          seenDone = true;
          continue;
        }

        if (trimmed.startsWith("data: ")) {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            if (parsed.usage) {
              if (typeof parsed.usage.prompt_tokens === "number") promptTokens = parsed.usage.prompt_tokens;
              if (typeof parsed.usage.completion_tokens === "number") completionTokens = parsed.usage.completion_tokens;
              if (typeof parsed.usage.total_tokens === "number") totalTokens = parsed.usage.total_tokens;
            }

            const choice = parsed.choices?.[0];
            if (choice?.finish_reason) {
              finishReason = choice.finish_reason;
            }

            if (choice?.delta?.reasoning || choice?.delta?.reasoning_content) {
              sawReasoningDelta = true;
            }

            const delta = choice?.delta?.content;
            if (delta) {
              if (timeToFirstTokenMs === undefined) {
                timeToFirstTokenMs = Math.round(performance.now() - startTime);
              }
              fullText += delta;
              receivedTokens++;
              yield { type: "token", token: delta };
            }
          } catch {
            // Ignore malformed partial chunks
          }
        }
      }
    }
  } catch (err: any) {
    if (
      request.signal?.aborted ||
      axios.isCancel(err) ||
      err.name === "AbortError" ||
      err.name === "CanceledError" ||
      err.code === "CLIENT_ABORTED" ||
      err.message?.includes("aborted") ||
      err.message?.includes("canceled")
    ) {
      console.log(`[LLM] [${correlationId}] [${request.task}] Stream aborted by client.`);
      throw new AIError("CLIENT_ABORTED", "Stream aborted by client.", {
        correlationId,
        statusCode: 499,
        retryable: false,
        cause: err,
      });
    }

    // Provider disconnect mid-stream
    throw new AIError("STREAM_INTERRUPTED", `Stream closed prematurely by provider: ${err.message}`, {
      correlationId,
      statusCode: 502,
      retryable: false,
      cause: err,
    });
  }

  // After stream loop finishes: verify stream wasn't abruptly cut off without completion
  if (!seenDone && !finishReason && receivedTokens > 0) {
    throw new AIError("STREAM_INTERRUPTED", "Stream was closed prematurely by provider without completion signal.", {
      correlationId,
      statusCode: 502,
      retryable: false,
    });
  }

  if (!fullText.trim()) {
    console.warn(
      `[LLM] [${correlationId}] [${request.task}] [stream] Completed with empty content (model=${model}, finishReason=${finishReason || "none"}, sawReasoning=${sawReasoningDelta}, tokens=${totalTokens}).`
    );
  }

  const latencyMs = Math.round(performance.now() - startTime);
  if (totalTokens === 0) {
    completionTokens = Math.ceil(fullText.length / 4);
    totalTokens = promptTokens + completionTokens;
  }

  const estimatedCostUsd = estimateCost(promptTokens, completionTokens);
  const usage: LLMUsage = {
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd,
  };

  sessionTelemetry.totalCalls += 1;
  sessionTelemetry.totalPromptTokens += promptTokens;
  sessionTelemetry.totalCompletionTokens += completionTokens;
  sessionTelemetry.totalTokens += totalTokens;
  sessionTelemetry.totalLatencyMs += latencyMs;
  sessionTelemetry.latencies.push(latencyMs);
  if (estimatedCostUsd !== null) {
    sessionTelemetry.totalCostUsd += estimatedCostUsd;
  }

  console.log(
    `[LLM] [${correlationId}] [${request.task}] [stream] model=${model} latency=${latencyMs}ms ttft=${timeToFirstTokenMs || latencyMs}ms tokens=(P:${promptTokens}, C:${completionTokens}, T:${totalTokens})`
  );

  const finalResponse: LLMResponse = {
    text: fullText,
    model,
    task: request.task,
    usage,
    latencyMs,
    attempts: 1,
    finishReason,
    correlationId,
    timeToFirstTokenMs,
  };

  yield { type: "usage", usage };
  yield { type: "done", response: finalResponse };
  return finalResponse;
}

const sessionTelemetry = {
  totalCalls: 0,
  totalPromptTokens: 0,
  totalCompletionTokens: 0,
  totalTokens: 0,
  totalLatencyMs: 0,
  totalCostUsd: 0,
  latencies: [] as number[],
};

export function resetLLMTelemetry(): void {
  sessionTelemetry.totalCalls = 0;
  sessionTelemetry.totalPromptTokens = 0;
  sessionTelemetry.totalCompletionTokens = 0;
  sessionTelemetry.totalTokens = 0;
  sessionTelemetry.totalLatencyMs = 0;
  sessionTelemetry.totalCostUsd = 0;
  sessionTelemetry.latencies = [];
}

export function getLLMTelemetry() {
  const sorted = [...sessionTelemetry.latencies].sort((a, b) => a - b);
  const p95 = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  const avg =
    sorted.length > 0
      ? Math.round(sessionTelemetry.totalLatencyMs / sessionTelemetry.totalCalls)
      : 0;

  return {
    totalLlmCalls: sessionTelemetry.totalCalls,
    avgLatencyMs: avg,
    p95LatencyMs: p95,
    totalTokens: sessionTelemetry.totalTokens,
    totalPromptTokens: sessionTelemetry.totalPromptTokens,
    totalCompletionTokens: sessionTelemetry.totalCompletionTokens,
    estimatedCostUsd: sessionTelemetry.totalCostUsd > 0 ? Number(sessionTelemetry.totalCostUsd.toFixed(6)) : null,
  };
}

export const llmClient = {
  complete,
  stream,
  getTelemetry: getLLMTelemetry,
  resetTelemetry: resetLLMTelemetry,
};

