import path from "node:path";
import { mkdirSync } from "node:fs";

export const DEFAULT_LOCAL_EMBEDDING_MODEL = "Xenova/bge-small-en-v1.5";
export const DEFAULT_LOCAL_EMBEDDING_DTYPE = "q8" as const;
export const BGE_MAX_SEQUENCE_LENGTH = 512;

export function getLocalEmbeddingModelId(): string {
  return process.env.LOCAL_EMBEDDING_MODEL?.trim() || DEFAULT_LOCAL_EMBEDDING_MODEL;
}

export function getLocalEmbeddingDtype(): string {
  return process.env.LOCAL_EMBEDDING_DTYPE?.trim() || DEFAULT_LOCAL_EMBEDDING_DTYPE;
}

export function getLocalEmbeddingCacheDir(): string {
  const configured = process.env.LOCAL_EMBEDDING_CACHE_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), ".cache", "huggingface");
}

type FeatureExtractionFn = (
  input: string,
  options?: { pooling?: "cls" | "mean" | "none"; normalize?: boolean; truncation?: boolean }
) => Promise<{ data?: ArrayLike<number>; tolist?: () => unknown } | ArrayLike<number>>;

let singletonPipeline: FeatureExtractionFn | null = null;
let loadingPromise: Promise<FeatureExtractionFn> | null = null;

// Concurrency = 1 FIFO queue to prevent overlapping ONNX inferences from spiking CPU/RAM
let queueTail: Promise<void> = Promise.resolve();

function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueTail.then(fn, fn);
  queueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Lazily downloads (if uncached) and initializes the singleton local ONNX
 * feature-extraction pipeline on CPU. Deduplicates concurrent load calls.
 */
export async function loadLocalEmbeddingPipeline(): Promise<FeatureExtractionFn> {
  if (singletonPipeline) {
    return singletonPipeline;
  }
  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    const modelId = getLocalEmbeddingModelId();
    const dtype = getLocalEmbeddingDtype();
    const cacheDir = getLocalEmbeddingCacheDir();
    mkdirSync(cacheDir, { recursive: true });

    // Indirect specifier lets hosted builds (`npm ci --omit=optional`) compile cleanly without ONNX types
    const transformersModule = "@huggingface/transformers";
    const transformers: any = await import(transformersModule);
    const { pipeline, env } = transformers;

    if (env) {
      env.cacheDir = cacheDir;
      env.allowLocalModels = true;
      env.allowRemoteModels = true;
      // Keep ONNX threading restrained for low-memory / low-vCPU hosts
      if (env.backends?.onnx?.wasm) {
        env.backends.onnx.wasm.numThreads = 1;
      }
    }

    const startMs = Date.now();
    const extractor = (await pipeline("feature-extraction", modelId, {
      dtype,
      device: "cpu",
      session_options: {
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
      },
    })) as FeatureExtractionFn;

    console.log(
      `[EmbeddingService] Loaded local model "${modelId}" (dtype=${dtype}, device=cpu) in ${Date.now() - startMs}ms`
    );
    singletonPipeline = extractor;
    return extractor;
  })();

  try {
    return await loadingPromise;
  } catch (err) {
    loadingPromise = null;
    throw err;
  }
}

/**
 * Extracts a normalized 384-dimensional CLS-pooled embedding locally on CPU.
 * Serializes calls with concurrency = 1.
 */
export async function embedLocally(text: string): Promise<number[]> {
  return await runExclusive(async () => {
    const extractor = await loadLocalEmbeddingPipeline();
    const output = await extractor(text, {
      pooling: "cls",
      normalize: true,
      truncation: true,
    });

    if (output && "data" in output && output.data) {
      return Array.from(output.data as ArrayLike<number>);
    }
    if (output && typeof (output as any).tolist === "function") {
      const list = (output as any).tolist();
      if (Array.isArray(list) && Array.isArray(list[0])) {
        return list[0].map((v: unknown) => Number(v));
      }
      if (Array.isArray(list)) {
        return list.map((v: unknown) => Number(v));
      }
    }
    if (Array.isArray(output)) {
      return output.map((v: unknown) => Number(v));
    }
    throw new Error("Local embedding pipeline returned an unexpected output format.");
  });
}

/**
 * Test helper to reset cached pipeline state cleanly between tests.
 */
export function resetLocalEmbeddingProviderForTesting(mockFn?: FeatureExtractionFn | null): void {
  singletonPipeline = mockFn ?? null;
  loadingPromise = null;
  queueTail = Promise.resolve();
}

export function isLocalPipelineLoaded(): boolean {
  return singletonPipeline !== null;
}
