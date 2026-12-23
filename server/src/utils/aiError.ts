/**
 * Centralized AI Error Classification & Sanitization System.
 * Standardizes all AI system errors, preventing sensitive information leakage (API keys, stack traces,
 * database connection strings, internal prompts, and raw chain-of-thought) to frontend clients.
 */

export type AIErrorCode =
  | "VALIDATION_ERROR"
  | "AUTH_ERROR"
  | "RATE_LIMITED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_STREAM_ERROR"
  | "DATABASE_ERROR"
  | "PERSISTENCE_ERROR"
  | "CLIENT_ABORTED"
  | "AGENT_TIMEOUT"
  | "AGENT_LOOP_LIMIT"
  | "STREAM_INTERRUPTED"
  | "DUPLICATE_REQUEST"
  | "WEB_SEARCH_TIMEOUT"
  | "WEB_SEARCH_RATE_LIMITED"
  | "WEB_SEARCH_PROVIDER_ERROR"
  | "WEB_SEARCH_INVALID_QUERY"
  | "WEB_SEARCH_UNAVAILABLE"
  | "WEB_SEARCH_ABORTED"
  | "UNKNOWN_ERROR";

export interface AISanitizedErrorResponse {
  success: false;
  errorCode: AIErrorCode;
  message: string;
  correlationId?: string;
  retryable?: boolean;
}

export class AIError extends Error {
  public readonly code: AIErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly correlationId?: string;
  public readonly cause?: unknown;

  constructor(
    code: AIErrorCode,
    message: string,
    options?: {
      statusCode?: number;
      retryable?: boolean;
      correlationId?: string;
      cause?: unknown;
    }
  ) {
    super(message);
    this.name = "AIError";
    this.code = code;
    this.statusCode = options?.statusCode ?? resolveStatusCode(code);
    this.retryable = options?.retryable ?? resolveDefaultRetryable(code);
    this.correlationId = options?.correlationId;
    this.cause = options?.cause;

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AIError);
    }
  }
}

function resolveStatusCode(code: AIErrorCode): number {
  switch (code) {
    case "VALIDATION_ERROR":
    case "WEB_SEARCH_INVALID_QUERY":
      return 400;
    case "AUTH_ERROR":
      return 401;
    case "DUPLICATE_REQUEST":
      return 409;
    case "RATE_LIMITED":
    case "WEB_SEARCH_RATE_LIMITED":
      return 429;
    case "CLIENT_ABORTED":
    case "WEB_SEARCH_ABORTED":
      return 499; // Client Closed Request
    case "PROVIDER_TIMEOUT":
    case "AGENT_TIMEOUT":
    case "WEB_SEARCH_TIMEOUT":
      return 504; // Gateway Timeout
    case "PROVIDER_UNAVAILABLE":
    case "WEB_SEARCH_UNAVAILABLE":
      return 503; // Service Unavailable
    case "PROVIDER_STREAM_ERROR":
    case "STREAM_INTERRUPTED":
    case "WEB_SEARCH_PROVIDER_ERROR":
      return 502; // Bad Gateway
    case "DATABASE_ERROR":
    case "PERSISTENCE_ERROR":
    case "AGENT_LOOP_LIMIT":
    case "UNKNOWN_ERROR":
    default:
      return 500;
  }
}

function resolveDefaultRetryable(code: AIErrorCode): boolean {
  switch (code) {
    case "RATE_LIMITED":
    case "WEB_SEARCH_RATE_LIMITED":
    case "PROVIDER_UNAVAILABLE":
    case "WEB_SEARCH_UNAVAILABLE":
    case "PROVIDER_TIMEOUT":
    case "WEB_SEARCH_TIMEOUT":
    case "WEB_SEARCH_PROVIDER_ERROR":
      return true;
    case "VALIDATION_ERROR":
    case "WEB_SEARCH_INVALID_QUERY":
    case "AUTH_ERROR":
    case "CLIENT_ABORTED":
    case "WEB_SEARCH_ABORTED":
    case "AGENT_LOOP_LIMIT":
    case "DUPLICATE_REQUEST":
    case "PERSISTENCE_ERROR":
    default:
      return false;
  }
}

/**
 * Normalizes any caught error into a typed AIError.
 */
export function classifyError(err: unknown, correlationId?: string): AIError {
  if (err instanceof AIError) {
    return correlationId && !err.correlationId
      ? new AIError(err.code, err.message, {
          statusCode: err.statusCode,
          retryable: err.retryable,
          correlationId,
          cause: err.cause,
        })
      : err;
  }

  const anyErr = err as any;
  const rawMsg = anyErr?.message || String(err);
  const lowerMsg = rawMsg.toLowerCase();
  const errCode = anyErr?.code;
  const status = anyErr?.response?.status || anyErr?.statusCode || anyErr?.status;

  // 1. Client abort / cancellation
  if (
    anyErr?.name === "AbortError" ||
    anyErr?.name === "CanceledError" ||
    errCode === "ERR_CANCELED" ||
    lowerMsg.includes("aborted") ||
    lowerMsg.includes("canceled") ||
    lowerMsg.includes("cancelled")
  ) {
    return new AIError("CLIENT_ABORTED", "Request was cancelled by client.", {
      statusCode: 499,
      retryable: false,
      correlationId,
      cause: err,
    });
  }

  // 2. Stream interruption
  if (
    lowerMsg.includes("stream closed prematurely") ||
    lowerMsg.includes("premature close") ||
    lowerMsg.includes("premature") ||
    lowerMsg.includes("stream_interrupted") ||
    lowerMsg.includes("stream interrupted") ||
    lowerMsg.includes("stream drop")
  ) {
    return new AIError(
      "STREAM_INTERRUPTED",
      "The stream was interrupted prematurely by the provider.",
      {
        statusCode: 502,
        retryable: false,
        correlationId,
        cause: err,
      }
    );
  }

  // 3. Provider Timeouts
  if (
    errCode === "ECONNABORTED" ||
    errCode === "ETIMEDOUT" ||
    status === 504 ||
    lowerMsg.includes("timeout") ||
    lowerMsg.includes("timed out")
  ) {
    return new AIError("PROVIDER_TIMEOUT", "AI provider request timed out.", {
      statusCode: 504,
      retryable: true,
      correlationId,
      cause: err,
    });
  }

  // 4. Rate Limiting (429)
  if (status === 429 || lowerMsg.includes("rate limit") || lowerMsg.includes("429")) {
    return new AIError("RATE_LIMITED", "AI provider rate limit reached. Please retry in a moment.", {
      statusCode: 429,
      retryable: true,
      correlationId,
      cause: err,
    });
  }

  // 5. Provider Unavailable (500, 502, 503)
  if (status === 500 || status === 502 || status === 503 || lowerMsg.includes("groq") || lowerMsg.includes("llm")) {
    return new AIError("PROVIDER_UNAVAILABLE", "AI model service is currently unavailable.", {
      statusCode: 503,
      retryable: true,
      correlationId,
      cause: err,
    });
  }

  // 6. Persistence / Database errors
  if (
    anyErr?.name === "MongooseError" ||
    anyErr?.name === "MongoServerError" ||
    anyErr?.name === "ValidationError" ||
    lowerMsg.includes("mongodb") ||
    lowerMsg.includes("mongoose") ||
    lowerMsg.includes("saveassistantmessage")
  ) {
    return new AIError("PERSISTENCE_ERROR", "Failed to persist conversation state.", {
      statusCode: 500,
      retryable: false,
      correlationId,
      cause: err,
    });
  }

  // 7. Unknown fallback
  return new AIError("UNKNOWN_ERROR", "An unexpected error occurred during AI processing.", {
    statusCode: 500,
    retryable: false,
    correlationId,
    cause: err,
  });
}

/**
 * Sanitizes an error for external client responses.
 * Never leaks stack traces, connection strings, keys, internal prompts, or raw model thought.
 */
export function sanitizeAIError(
  err: unknown,
  correlationId?: string
): { statusCode: number; payload: AISanitizedErrorResponse } {
  const classified = classifyError(err, correlationId);

  // Safe user-facing message mapping
  let userFriendlyMessage = classified.message;
  switch (classified.code) {
    case "VALIDATION_ERROR":
      userFriendlyMessage = "Invalid request parameters.";
      break;
    case "AUTH_ERROR":
      userFriendlyMessage = "Authentication required or session expired.";
      break;
    case "RATE_LIMITED":
      userFriendlyMessage = "Service is experiencing high traffic. Please retry in a few seconds.";
      break;
    case "PROVIDER_TIMEOUT":
      userFriendlyMessage = "The AI model response timed out. Please try asking again.";
      break;
    case "PROVIDER_UNAVAILABLE":
      userFriendlyMessage = "The AI service is temporarily unavailable. Please try again shortly.";
      break;
    case "PROVIDER_STREAM_ERROR":
    case "STREAM_INTERRUPTED":
      userFriendlyMessage = "Generation was interrupted. The response may be incomplete.";
      break;
    case "CLIENT_ABORTED":
      userFriendlyMessage = "Generation stopped by user.";
      break;
    case "PERSISTENCE_ERROR":
    case "DATABASE_ERROR":
      userFriendlyMessage = "The answer was generated, but saving to conversation history failed.";
      break;
    case "AGENT_LOOP_LIMIT":
      userFriendlyMessage = "The agent reached its reasoning step limit without resolving a new action.";
      break;
    case "DUPLICATE_REQUEST":
      userFriendlyMessage = "An AI task is already in progress for this conversation.";
      break;
    case "UNKNOWN_ERROR":
    default:
      userFriendlyMessage = "An unexpected error occurred while processing your request.";
      break;
  }

  return {
    statusCode: classified.statusCode,
    payload: {
      success: false,
      errorCode: classified.code,
      message: userFriendlyMessage,
      correlationId: classified.correlationId,
      retryable: classified.retryable,
    },
  };
}
