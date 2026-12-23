import {
  HUGGING_FACE_EMBEDDING_MODEL,
  HUGGING_FACE_EMBEDDING_PROVIDER,
  getHuggingFaceClient,
} from "../../config/huggingface.js";
import { AIError } from "../../utils/aiError.js";
import {
  embedWithCloudflare,
  getCloudflareEmbeddingModel,
  hasCloudflareAiCredentials,
} from "./cloudflareEmbeddingProvider.js";

export const EMBEDDING_DIMENSIONS = 384;
export const BGE_MAX_SEQUENCE_LENGTH = 512;
export const BGE_QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: ";

const DEFAULT_HOSTED_TIMEOUT_MS = 15_000;
const DEFAULT_LOCAL_TIMEOUT_MS = 60_000;
const MAX_RATE_LIMIT_RETRIES = 2;

export type EmbeddingProviderName = "local" | "cloudflare" | "huggingface";
export type EmbeddingInputType = "document" | "query";

export interface EmbeddingMetadata {
  provider: EmbeddingProviderName;
  model: string;
  dimensions: number;
  pooling: "cls";
  normalized: true;
  maxTokens: number;
  dtype?: string;
  version: string;
}

export interface EmbeddingOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  inputType?: EmbeddingInputType;
  provider?: EmbeddingProviderName;
  providerFn?: (text: string) => Promise<unknown>;
}

/**
 * Resolves active embedding provider:
 * - Explicit EMBEDDING_PROVIDER=local | cloudflare | huggingface always wins.
 * - Outside production: defaults to "local" (free ONNX CPU, zero API calls).
 * - In production: defaults to "cloudflare" when CF credentials are configured, else "huggingface".
 */
export function getEmbeddingProvider(): EmbeddingProviderName {
  const configured = process.env.EMBEDDING_PROVIDER?.trim().toLowerCase();
  if (configured === "local") return "local";
  if (configured === "cloudflare") return "cloudflare";
  if (configured === "huggingface") return "huggingface";
  if (process.env.NODE_ENV === "production") {
    return hasCloudflareAiCredentials() ? "cloudflare" : "huggingface";
  }
  return "local";
}

export function shouldApplyBgeQueryPrefix(inputType?: EmbeddingInputType): boolean {
  if (inputType !== "query") return false;
  const envFlag = process.env.BGE_APPLY_QUERY_PREFIX?.trim().toLowerCase();
  if (envFlag === "false" || envFlag === "0") return false;
  return true;
}

/**
 * Returns provenance metadata stamped on newly indexed chunks.
 */
export function getEmbeddingMetadata(providerOverride?: EmbeddingProviderName): EmbeddingMetadata {
  const provider = providerOverride ?? getEmbeddingProvider();
  if (provider === "local") {
    const model = process.env.LOCAL_EMBEDDING_MODEL?.trim() || "Xenova/bge-small-en-v1.5";
    const dtype = process.env.LOCAL_EMBEDDING_DTYPE?.trim() || "q8";
    return {
      provider: "local",
      model,
      dimensions: EMBEDDING_DIMENSIONS,
      pooling: "cls",
      normalized: true,
      maxTokens: BGE_MAX_SEQUENCE_LENGTH,
      dtype,
      version: `bge-small-en-v1.5:local:${dtype}:384`,
    };
  }
  if (provider === "cloudflare") {
    return {
      provider: "cloudflare",
      model: getCloudflareEmbeddingModel(),
      dimensions: EMBEDDING_DIMENSIONS,
      pooling: "cls",
      normalized: true,
      maxTokens: BGE_MAX_SEQUENCE_LENGTH,
      version: "bge-small-en-v1.5:cf:cls:384",
    };
  }
  return {
    provider: "huggingface",
    model: HUGGING_FACE_EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    pooling: "cls",
    normalized: true,
    maxTokens: BGE_MAX_SEQUENCE_LENGTH,
    version: "bge-small-en-v1.5:hf:384",
  };
}

/**
 * Versions compatible with the active embedding space.
 * Cross-provider mixing stays DISABLED by default unless explicitly opted in
 * via ALLOW_CROSS_PROVIDER_BGE_MIX=true.
 */
export function getCompatibleEmbeddingVersions(providerOverride?: EmbeddingProviderName): Set<string> {
  const active = getEmbeddingMetadata(providerOverride).version;
  const compatible = new Set<string>([active]);
  if (process.env.ALLOW_CROSS_PROVIDER_BGE_MIX?.trim().toLowerCase() === "true") {
    const localDtype = process.env.LOCAL_EMBEDDING_DTYPE?.trim() || "q8";
    compatible.add(`bge-small-en-v1.5:local:${localDtype}:384`);
    compatible.add("bge-small-en-v1.5:cf:cls:384");
    compatible.add("bge-small-en-v1.5:hf:384");
  }
  return compatible;
}

/**
 * Validates that an embedding vector matches the 384-dimensional numeric contract
 * with finite, non-degenerate values.
 */
export function validateEmbeddingVector(vector: unknown, expectedDims = EMBEDDING_DIMENSIONS): number[] {
  if (!Array.isArray(vector)) {
    throw new AIError("PROVIDER_UNAVAILABLE", "Embedding provider returned a non-array vector.", { statusCode: 502 });
  }
  if (vector.length !== expectedDims) {
    throw new AIError(
      "PROVIDER_UNAVAILABLE",
      `Embedding vector dimension mismatch (expected ${expectedDims}, received ${vector.length}).`,
      { statusCode: 502 }
    );
  }
  let nonZeroCount = 0;
  for (let i = 0; i < vector.length; i++) {
    const v = vector[i];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new AIError("PROVIDER_UNAVAILABLE", "Embedding vector contains non-finite numeric values.", { statusCode: 502 });
    }
    if (v !== 0) nonZeroCount++;
  }
  if (nonZeroCount === 0) {
    throw new AIError("PROVIDER_UNAVAILABLE", "Embedding vector is degenerate (all zeros).", { statusCode: 502 });
  }
  return vector as number[];
}

function getHttpStatusFromError(error: any): number | undefined {
  const status = error?.httpResponse?.status ?? error?.status ?? error?.statusCode;
  return typeof status === "number" && Number.isFinite(status) ? status : undefined;
}

export function classifyHuggingFaceError(error: any): AIError {
  if (error instanceof AIError) return error;

  const status = getHttpStatusFromError(error);
  const name = error?.name || "EmbeddingProviderError";

  if (status === 402) {
    console.error(`[EmbeddingService] Hugging Face HTTP 402 (billing/credits required)`);
    return new AIError(
      "PROVIDER_UNAVAILABLE",
      "Hugging Face inference requires billing verification or credits (HTTP 402).",
      { statusCode: 402, retryable: false }
    );
  }
  if (status === 401 || status === 403) {
    console.error(`[EmbeddingService] Hugging Face HTTP ${status} (authentication/permission failure)`);
    return new AIError(
      "AUTH_ERROR",
      `Hugging Face authentication or permission failure (HTTP ${status}).`,
      { statusCode: status, retryable: false }
    );
  }
  if (status === 429) {
    console.error(`[EmbeddingService] Hugging Face HTTP 429 (rate limited)`);
    return new AIError(
      "RATE_LIMITED",
      "Hugging Face inference rate limit exceeded (HTTP 429).",
      { statusCode: 429, retryable: true }
    );
  }
  if (status === 503) {
    console.error(`[EmbeddingService] Hugging Face HTTP 503 (temporarily unavailable)`);
    return new AIError(
      "PROVIDER_UNAVAILABLE",
      "Hugging Face inference service is temporarily unavailable (HTTP 503).",
      { statusCode: 503, retryable: true }
    );
  }

  console.error(
    `[EmbeddingService] Provider error: name=${name}${status !== undefined ? ` status=${status}` : ""}`
  );
  return new AIError("PROVIDER_UNAVAILABLE", "Embedding service is temporarily unavailable.", {
    statusCode: status && status >= 400 && status < 600 ? status : 503,
    retryable: status ? status >= 500 : true,
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 }));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 }));
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function runWithTimeoutAndAbort<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          reject(new AIError("PROVIDER_TIMEOUT", "Embedding request timed out.", { statusCode: 504 }));
        }, timeoutMs);
      }),
      ...(signal
        ? [
            new Promise<never>((_, reject) => {
              onAbort = () =>
                reject(new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 }));
              signal.addEventListener("abort", onAbort, { once: true });
            }),
          ]
        : []),
    ]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
    if (onAbort && signal) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

async function invokeHuggingFaceWithRetry(
  input: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown> {
  let attempt = 0;
  while (true) {
    try {
      return await runWithTimeoutAndAbort(
        () =>
          getHuggingFaceClient().featureExtraction({
            model: HUGGING_FACE_EMBEDDING_MODEL,
            provider: HUGGING_FACE_EMBEDDING_PROVIDER,
            inputs: input,
          }),
        timeoutMs,
        signal
      );
    } catch (error: any) {
      if (error instanceof AIError) {
        throw error;
      }
      const status = getHttpStatusFromError(error);
      if (status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        attempt += 1;
        const backoffMs = attempt === 1 ? 400 : 1000;
        console.warn(
          `[EmbeddingService] Hugging Face HTTP 429 — bounded retry ${attempt}/${MAX_RATE_LIMIT_RETRIES} after ${backoffMs}ms`
        );
        await sleep(backoffMs, signal);
        continue;
      }
      throw classifyHuggingFaceError(error);
    }
  }
}

/**
 * Generates and validates a 384-dimensional embedding vector using:
 * - "local": CPU ONNX (`Xenova/bge-small-en-v1.5`, q8, dynamically imported — never loaded in hosted mode)
 * - "cloudflare": Cloudflare Workers AI (`@cf/baai/bge-small-en-v1.5`, explicit `pooling: "cls"`, L2)
 * - "huggingface": Hugging Face Inference API (`BAAI/bge-small-en-v1.5`, provider `hf-inference`)
 */
export async function generateEmbedding(text: string, options: EmbeddingOptions = {}): Promise<number[]> {
  const cleanedText = (text || "").trim().replace(/\s+/g, " ");
  if (!cleanedText) {
    throw new AIError("VALIDATION_ERROR", "Cannot generate embedding for empty or whitespace-only text.", {
      statusCode: 400,
    });
  }

  if (options.signal?.aborted) {
    throw new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 });
  }

  const provider = options.provider ?? getEmbeddingProvider();
  const formattedText = shouldApplyBgeQueryPrefix(options.inputType)
    ? `${BGE_QUERY_INSTRUCTION}${cleanedText}`
    : cleanedText;

  const parsedEnvTimeout = Number.parseInt(process.env.EMBEDDING_TIMEOUT_MS || "", 10);
  const defaultTimeout = provider === "local" ? DEFAULT_LOCAL_TIMEOUT_MS : DEFAULT_HOSTED_TIMEOUT_MS;
  const timeoutMs =
    options.timeoutMs ??
    (Number.isFinite(parsedEnvTimeout) && parsedEnvTimeout > 0
      ? parsedEnvTimeout
      : defaultTimeout);

  try {
    let result: unknown;
    if (options.providerFn) {
      result = await runWithTimeoutAndAbort(() => options.providerFn!(formattedText), timeoutMs, options.signal);
    } else if (provider === "local") {
      // Dynamic import guarantees ONNX native dependencies are NEVER loaded in hosted mode
      const { embedLocally } = await import("./localEmbeddingProvider.js");
      result = await runWithTimeoutAndAbort(() => embedLocally(formattedText), timeoutMs, options.signal);
    } else if (provider === "cloudflare") {
      result = await embedWithCloudflare(formattedText, { timeoutMs, signal: options.signal });
    } else {
      result = await invokeHuggingFaceWithRetry(formattedText, timeoutMs, options.signal);
    }

    return validateEmbeddingVector(result, EMBEDDING_DIMENSIONS);
  } catch (error: any) {
    if (error instanceof AIError) {
      throw error;
    }
    if (provider === "huggingface") {
      throw classifyHuggingFaceError(error);
    }
    console.error(`[EmbeddingService] ${provider} provider error: name=${error?.name || "EmbeddingError"}`);
    throw new AIError("PROVIDER_UNAVAILABLE", "Embedding service is temporarily unavailable.", {
      statusCode: 503,
      retryable: true,
    });
  }
}
