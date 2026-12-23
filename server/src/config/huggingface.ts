import { HfInference } from "@huggingface/inference";
import dotenv from "dotenv";

dotenv.config();

export const HUGGING_FACE_EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5";
export const HUGGING_FACE_EMBEDDING_PROVIDER = "hf-inference" as const;

let cachedClient: HfInference | null = null;

/**
 * Lazily constructs the Hugging Face client so running with
 * EMBEDDING_PROVIDER=local never crashes at import time when HF_TOKEN is unset.
 */
export function getHuggingFaceClient(): HfInference {
  const token = process.env.HF_TOKEN?.trim();
  if (!token) {
    throw new Error("HF_TOKEN is not defined in environment variables");
  }
  if (!cachedClient) {
    cachedClient = new HfInference(token);
  }
  return cachedClient;
}

/**
 * Backward-compatible lazy proxy reference to the HfInference client.
 */
export const huggingFace = new Proxy({} as HfInference, {
  get(_target, prop) {
    const client = getHuggingFaceClient() as any;
    const value = client[prop];
    return typeof value === "function" ? value.bind(client) : value;
  },
});
