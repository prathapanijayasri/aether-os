import { AIError } from "../../utils/aiError.js";

export const DEFAULT_CLOUDFLARE_EMBEDDING_MODEL = "@cf/baai/bge-small-en-v1.5";
const CLOUDFLARE_ACCOUNT_ID_REGEX = /^[a-fA-F0-9]{32}$/;
const MAX_RATE_LIMIT_RETRIES = 2;

export function getCloudflareEmbeddingModel(): string {
  return process.env.CF_EMBEDDING_MODEL?.trim() || DEFAULT_CLOUDFLARE_EMBEDDING_MODEL;
}

export function hasCloudflareAiCredentials(): boolean {
  const accountId = process.env.CF_ACCOUNT_ID?.trim().replace(/^["']|["']$/g, "");
  const apiToken = process.env.CF_API_TOKEN?.trim().replace(/^["']|["']$/g, "");
  if (!accountId || !apiToken) return false;
  if (!CLOUDFLARE_ACCOUNT_ID_REGEX.test(accountId)) return false;
  if (/\s/.test(apiToken)) return false;
  return true;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new AIError("PROVIDER_UNAVAILABLE", "Cloudflare embedding contains non-finite values.", {
        statusCode: 502,
      });
    }
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0 || !Number.isFinite(norm)) {
    throw new AIError("PROVIDER_UNAVAILABLE", "Cloudflare embedding is degenerate (zero norm).", {
      statusCode: 502,
    });
  }
  return vec.map((v) => v / norm);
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
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function buildCombinedSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!external) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([external, timeoutSignal]);
  }
  return timeoutSignal;
}

export interface CloudflareEmbedOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

/**
 * Generates an L2-normalized, CLS-pooled 384-d embedding using Cloudflare Workers AI
 * (`@cf/baai/bge-small-en-v1.5`). Bounded timeout, bounded 429 retries, sanitized logs.
 */
export async function embedWithCloudflare(
  text: string,
  options: CloudflareEmbedOptions = {}
): Promise<number[]> {
  const accountId = process.env.CF_ACCOUNT_ID?.trim().replace(/^["']|["']$/g, "");
  const apiToken = process.env.CF_API_TOKEN?.trim().replace(/^["']|["']$/g, "");

  if (!accountId || !CLOUDFLARE_ACCOUNT_ID_REGEX.test(accountId) || !apiToken || /\s/.test(apiToken)) {
    throw new AIError(
      "AUTH_ERROR",
      "Cloudflare Workers AI credentials (CF_ACCOUNT_ID, CF_API_TOKEN) are missing or malformed.",
      { statusCode: 500, retryable: false }
    );
  }

  const model = getCloudflareEmbeddingModel();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const doFetch = options.fetchFn ?? fetch;
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  let attempt = 0;
  while (true) {
    if (options.signal?.aborted) {
      throw new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 });
    }

    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: [text],
          pooling: "cls",
        }),
        signal: buildCombinedSignal(timeoutMs, options.signal),
      });
    } catch (err: any) {
      if (options.signal?.aborted) {
        throw new AIError("CLIENT_ABORTED", "Embedding generation aborted.", { statusCode: 499 });
      }
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new AIError("PROVIDER_TIMEOUT", "Cloudflare embedding request timed out.", {
          statusCode: 504,
          retryable: true,
        });
      }
      console.error(`[EmbeddingService] Cloudflare network error: name=${err?.name || "FetchError"}`);
      throw new AIError("PROVIDER_UNAVAILABLE", "Cloudflare embedding service is unreachable.", {
        statusCode: 503,
        retryable: true,
      });
    }

    if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      attempt += 1;
      const backoffMs = attempt === 1 ? 400 : 1000;
      console.warn(
        `[EmbeddingService] Cloudflare HTTP 429 — bounded retry ${attempt}/${MAX_RATE_LIMIT_RETRIES} after ${backoffMs}ms`
      );
      await sleep(backoffMs, options.signal);
      continue;
    }

    if (!response.ok) {
      const status = response.status;
      if (status === 402) {
        console.error("[EmbeddingService] Cloudflare HTTP 402 (billing required)");
        throw new AIError(
          "PROVIDER_UNAVAILABLE",
          "Cloudflare Workers AI requires billing (HTTP 402).",
          { statusCode: 402, retryable: false }
        );
      }
      if (status === 401 || status === 403) {
        console.error(`[EmbeddingService] Cloudflare HTTP ${status} (authentication/permission failure)`);
        throw new AIError(
          "AUTH_ERROR",
          `Cloudflare Workers AI authentication or permission failure (HTTP ${status}).`,
          { statusCode: status, retryable: false }
        );
      }
      if (status === 404) {
        console.error("[EmbeddingService] Cloudflare HTTP 404 (invalid account ID or model)");
        throw new AIError(
          "PROVIDER_UNAVAILABLE",
          "Cloudflare Workers AI model or account endpoint not found (HTTP 404).",
          { statusCode: 404, retryable: false }
        );
      }
      if (status === 429) {
        console.error("[EmbeddingService] Cloudflare HTTP 429 (rate/quota limit exceeded)");
        throw new AIError(
          "RATE_LIMITED",
          "Cloudflare Workers AI rate or daily quota limit exceeded (HTTP 429).",
          { statusCode: 429, retryable: true }
        );
      }
      console.error(`[EmbeddingService] Cloudflare HTTP ${status}`);
      throw new AIError(
        "PROVIDER_UNAVAILABLE",
        `Cloudflare Workers AI is temporarily unavailable (HTTP ${status}).`,
        { statusCode: status >= 500 ? status : 503, retryable: status >= 500 }
      );
    }

    const payload: any = await response.json().catch(() => null);
    if (!payload || payload.success === false) {
      console.error("[EmbeddingService] Cloudflare returned unsuccessful response body");
      throw new AIError("PROVIDER_UNAVAILABLE", "Cloudflare Workers AI returned an unsuccessful response.", {
        statusCode: 502,
      });
    }

    const vec = payload?.result?.data?.[0];
    if (!Array.isArray(vec)) {
      throw new AIError("PROVIDER_UNAVAILABLE", "Cloudflare Workers AI returned a non-array embedding.", {
        statusCode: 502,
      });
    }

    return l2Normalize(vec);
  }
}
