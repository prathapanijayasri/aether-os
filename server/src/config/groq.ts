import dotenv from "dotenv";

dotenv.config();

export const GROQ_CHAT_MODEL = process.env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b";

// Model routing configuration
export const LLM_FAST_MODEL = process.env.LLM_FAST_MODEL?.trim() || GROQ_CHAT_MODEL;
export const LLM_CAPABLE_MODEL = process.env.LLM_CAPABLE_MODEL?.trim() || GROQ_CHAT_MODEL;
export const LLM_JUDGE_MODEL = process.env.LLM_JUDGE_MODEL?.trim() || GROQ_CHAT_MODEL;

// Bounded timeout configuration
export const LLM_DEFAULT_TIMEOUT_MS = parseInt(process.env.LLM_TIMEOUT_MS || "30000", 10);

// Cost estimation configuration ($ per 1 Million tokens)
export const LLM_INPUT_COST_PER_1M = process.env.LLM_INPUT_COST_PER_1M
  ? parseFloat(process.env.LLM_INPUT_COST_PER_1M)
  : null;
export const LLM_OUTPUT_COST_PER_1M = process.env.LLM_OUTPUT_COST_PER_1M
  ? parseFloat(process.env.LLM_OUTPUT_COST_PER_1M)
  : null;
