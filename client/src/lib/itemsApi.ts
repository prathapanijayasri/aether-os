import axios from "axios";

export const API_BASE = import.meta.env?.VITE_API_URL || "http://localhost:5000";

const api = axios.create({
  baseURL: API_BASE,
});

export type KnowledgeItem = {
  _id: string;
  userId: string;
  type: "link" | "pdf" | "youtube" | "note" | "github";
  title: string;
  originalUrl?: string;
  storageKey?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  status: "pending" | "processing" | "ready" | "failed";
  errorMessage?: string;
  summary?: string;
  tags?: string[];
  collectionId?: string;
  createdAt: string;
  updatedAt: string;
};

export type Collection = {
  _id: string;
  userId: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  itemCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type Flashcard = {
  front: string;
  back: string;
  hint?: string;
};

export type FlashcardSet = {
  _id: string;
  userId: string;
  itemId?: string;
  title: string;
  cards: Flashcard[];
  createdAt: string;
  updatedAt: string;
};

export type QuizQuestion = {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
};

export type QuizAttempt = {
  score: number;
  total: number;
  date: string;
};

export type Quiz = {
  _id: string;
  userId: string;
  itemId?: string;
  title: string;
  questions: QuizQuestion[];
  attempts: QuizAttempt[];
  createdAt: string;
  updatedAt: string;
};

export type Note = {
  _id: string;
  userId: string;
  itemId?: string;
  title: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
};

export type Activity = {
  _id: string;
  userId: string;
  action: string;
  title: string;
  details?: Record<string, any>;
  itemId?: string;
  createdAt: string;
};

export type AnalyticsStats = {
  totalDocuments: number;
  typeCounts: {
    pdf: number;
    youtube: number;
    link: number;
    note: number;
    github?: number;
  };
  totalChunks: number;
  studyMetrics: {
    flashcardSetsCount: number;
    quizzesCount: number;
    totalQuizAttempts: number;
    avgQuizScore: number;
    notesCount: number;
  };
  aiMetrics: {
    conversationsCount: number;
    messagesCount: number;
  };
  topTags: { tag: string; count: number }[];
  recentActivities: Activity[];
};

export type SearchMode = "hybrid" | "vector" | "keyword";

export type HybridSearchResult = {
  text: string;
  score: number;
  itemId: string;
  matchType?: "vector" | "keyword" | "hybrid";
  itemTitle?: string;
};

export type AgentStep = {
  stepIndex: number;
  tool: string;
  query?: string;
  thought?: string;
  sanitizedInput?: string;
  statusSummary?: string;
  resultSummary?: string;
  latencyMs?: number;
  resultCount?: number;
};

export type AgentTaskResponse = {
  answer: string;
  steps: AgentStep[];
  sources: { itemId?: string; title: string; text: string; url?: string }[];
  conversationId?: string;
  title?: string;
  agentRunId?: string;
  telemetry?: any;
};

export type GraphNode = {
  id: string;
  label: string;
  type: "document" | "collection" | "tag" | "entity";
  color?: string;
  val: number;
  entityType?: string;
};

export type GraphLink = {
  source: string;
  target: string;
  label?: string;
};

export type KnowledgeGraphData = {
  nodes: GraphNode[];
  links: GraphLink[];
};

export type MemoryType =
  | "preference"
  | "goal"
  | "project_context"
  | "personal_context"
  | "learning_context"
  | "instruction";

export type MemorySource = "explicit_user" | "inferred" | "imported";

export type MemoryStatus = "active" | "pending_confirmation" | "superseded" | "deleted";

export type MemoryItem = {
  _id: string;
  userId: string;
  content: string;
  type: MemoryType;
  source: MemorySource;
  confidence: number;
  status: MemoryStatus;
  lastUsedAt?: string;
  usageCount?: number;
  category?: string;
  key?: string;
  value?: string;
  createdAt: string;
  updatedAt?: string;
};

export type Conversation = {
  _id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
};

export type DBMessage = {
  _id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  sources?: { itemId?: string; title: string; text: string; url?: string; score?: number }[];
  agentRunId?: string;
  agentSteps?: {
    stepIndex: number;
    tool: string;
    sanitizedInput?: string;
    statusSummary: string;
  }[];
  telemetry?: any;
  createdAt: string;
};

type ApiResponse<T> = {
  success: boolean;
  data: T;
  error?: string;
};

const authHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
});

// ==================== Items API ====================

export async function listItems(token: string, params?: { collectionId?: string; tag?: string }) {
  const response = await api.get<ApiResponse<KnowledgeItem[]>>("/api/items", {
    headers: authHeaders(token),
    params,
  });
  return response.data.data;
}

export async function saveLink(token: string, payload: { url: string; title?: string; collectionId?: string }) {
  const response = await api.post<ApiResponse<KnowledgeItem>>("/api/items/link", payload, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function uploadPdf(token: string, formData: FormData, timeoutMs = 30000) {
  const response = await api.post<ApiResponse<KnowledgeItem>>("/api/items/upload", formData, {
    headers: {
      ...authHeaders(token),
      "Content-Type": "multipart/form-data",
    },
    timeout: timeoutMs,
  });
  return response.data.data;
}

export async function updateItemTitle(token: string, itemId: string, title: string) {
  const response = await api.patch<ApiResponse<KnowledgeItem>>(
    `/api/items/${itemId}`,
    { title },
    { headers: authHeaders(token) }
  );
  return response.data.data;
}

export async function updateItemTags(token: string, itemId: string, tags: string[]) {
  const response = await api.patch<ApiResponse<KnowledgeItem>>(
    `/api/items/${itemId}`,
    { tags },
    { headers: authHeaders(token) }
  );
  return response.data.data;
}

export async function assignItemCollection(token: string, itemId: string, collectionId: string | null) {
  const response = await api.patch<ApiResponse<KnowledgeItem>>(
    `/api/items/${itemId}/collection`,
    { collectionId },
    { headers: authHeaders(token) }
  );
  return response.data.data;
}

export async function deleteItem(token: string, itemId: string) {
  await api.delete(`/api/items/${itemId}`, {
    headers: authHeaders(token),
  });
}

export async function retryItem(token: string, itemId: string): Promise<KnowledgeItem> {
  const response = await api.post<ApiResponse<KnowledgeItem>>(
    `/api/items/${itemId}/retry`,
    {},
    { headers: authHeaders(token) }
  );
  return response.data.data;
}

export async function getItem(token: string, itemId: string) {
  const response = await api.get<ApiResponse<KnowledgeItem>>(`/api/items/${itemId}`, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function fetchItemFileBlob(token: string, itemId: string): Promise<Blob> {
  const response = await api.get(`/api/items/${itemId}/file`, {
    headers: authHeaders(token),
    responseType: "blob",
  });
  return response.data;
}

// ==================== Agent Mode API ====================

export async function runAgentTask(
  token: string,
  payload: { prompt: string; itemId?: string; collectionId?: string; conversationId?: string }
): Promise<AgentTaskResponse> {
  const response = await api.post<ApiResponse<AgentTaskResponse>>("/api/agent/run", payload, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// ==================== Knowledge Graph API ====================

export async function getKnowledgeGraphData(token: string): Promise<KnowledgeGraphData> {
  const response = await api.get<ApiResponse<KnowledgeGraphData>>("/api/graph", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// ==================== Memory API ====================

export async function listMemories(
  token: string,
  params?: { status?: string; type?: string; query?: string }
): Promise<MemoryItem[]> {
  const response = await api.get<ApiResponse<MemoryItem[]>>("/api/memory", {
    headers: authHeaders(token),
    params,
  });
  return response.data.data;
}

export async function addMemory(
  token: string,
  payload: {
    content: string;
    type?: MemoryType;
    confidence?: number;
    source?: MemorySource;
    category?: string;
    key?: string;
    value?: string;
  }
): Promise<MemoryItem> {
  const response = await api.post<ApiResponse<MemoryItem>>("/api/memory", payload, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function updateMemory(
  token: string,
  id: string,
  payload: { content?: string; type?: MemoryType; status?: MemoryStatus }
): Promise<MemoryItem> {
  const response = await api.patch<ApiResponse<MemoryItem>>(`/api/memory/${id}`, payload, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function deleteMemory(token: string, id: string): Promise<void> {
  await api.delete(`/api/memory/${id}`, {
    headers: authHeaders(token),
  });
}

// ==================== Hybrid Search API ====================

export async function performSearch(
  token: string,
  query: string,
  mode: SearchMode = "hybrid"
): Promise<{ success: boolean; mode: SearchMode; results: HybridSearchResult[] }> {
  const response = await api.post("/api/search", { query, mode }, { headers: authHeaders(token) });
  return response.data;
}

// ==================== Collections API ====================

export async function listCollections(token: string): Promise<Collection[]> {
  const response = await api.get<ApiResponse<Collection[]>>("/api/collections", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function createCollection(
  token: string,
  payload: { name: string; description?: string; color?: string; icon?: string }
): Promise<Collection> {
  const response = await api.post<ApiResponse<Collection>>("/api/collections", payload, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function deleteCollection(token: string, id: string): Promise<void> {
  await api.delete(`/api/collections/${id}`, {
    headers: authHeaders(token),
  });
}

// ==================== Flashcards API ====================

export async function generateFlashcards(token: string, itemId: string): Promise<FlashcardSet> {
  const response = await api.post<ApiResponse<FlashcardSet>>(`/api/flashcards/generate/${itemId}`, {}, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function getFlashcardsByItem(token: string, itemId: string): Promise<FlashcardSet[]> {
  const response = await api.get<ApiResponse<FlashcardSet[]>>(`/api/flashcards/item/${itemId}`, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function listFlashcardSets(token: string): Promise<FlashcardSet[]> {
  const response = await api.get<ApiResponse<FlashcardSet[]>>("/api/flashcards", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// ==================== Quizzes API ====================

export async function generateQuiz(token: string, itemId: string): Promise<Quiz> {
  const response = await api.post<ApiResponse<Quiz>>(`/api/quizzes/generate/${itemId}`, {}, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function submitQuizAttempt(
  token: string,
  quizId: string,
  score: number,
  total: number
): Promise<Quiz> {
  const response = await api.post<ApiResponse<Quiz>>(
    `/api/quizzes/${quizId}/submit`,
    { score, total },
    { headers: authHeaders(token) }
  );
  return response.data.data;
}

export async function listQuizzes(token: string): Promise<Quiz[]> {
  const response = await api.get<ApiResponse<Quiz[]>>("/api/quizzes", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// ==================== Study Notes API ====================

export async function generateStudyNotes(token: string, itemId: string): Promise<Note> {
  const response = await api.post<ApiResponse<Note>>(`/api/notes/generate/${itemId}`, {}, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function listNotes(token: string): Promise<Note[]> {
  const response = await api.get<ApiResponse<Note[]>>("/api/notes", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function getNote(token: string, id: string): Promise<Note> {
  const response = await api.get<ApiResponse<Note>>(`/api/notes/${id}`, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// ==================== Analytics & Activity API ====================

export async function getAnalyticsStats(token: string): Promise<AnalyticsStats> {
  const response = await api.get<ApiResponse<AnalyticsStats>>("/api/analytics/stats", {
    headers: authHeaders(token),
  });
  return response.data.data;
}

export async function listActivities(token: string, limit = 20): Promise<Activity[]> {
  const response = await api.get<ApiResponse<Activity[]>>("/api/activity", {
    headers: authHeaders(token),
    params: { limit },
  });
  return response.data.data;
}

// ==================== Chat & Conversation API ====================

export type ChatSource = {
  itemId: string;
  score: number;
  text: string;
  itemTitle?: string;
};

export type ChatResponse = {
  success: boolean;
  answer: string;
  sources: ChatSource[];
  conversationId?: string;
  title?: string;
  error?: string;
};

export async function sendChatMessage(
  token: string,
  payload: { question: string; itemId?: string; conversationId?: string }
): Promise<ChatResponse> {
  const response = await api.post<ChatResponse>("/api/chat", payload, {
    headers: authHeaders(token),
  });
  return response.data;
}

export async function getAgentRun(token: string, runId: string): Promise<any> {
  const response = await api.get<{ success: boolean; data: any }>(`/api/agent/runs/${runId}`, {
    headers: authHeaders(token),
  });
  return response.data.data;
}

// Exported SSE helper to parse server-sent events progressively across arbitrary chunk boundaries
export async function parseSseStream(
  response: Response,
  onEvent: (event: { type: string; data: any }) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!response.body) throw new Error("Response body is not readable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";
  let dataLines: string[] = [];
  let receivedDoneOrError = false;
  let abortedByClient = false;

  const handleAbort = () => {
    abortedByClient = true;
    reader.cancel().catch(() => {});
  };

  if (signal) {
    if (signal.aborted) {
      abortedByClient = true;
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      return;
    }
    signal.addEventListener("abort", handleAbort, { once: true });
  }

  const dispatchEvent = () => {
    if (dataLines.length === 0) {
      currentEvent = "message";
      return;
    }
    const eventType = currentEvent || "message";
    const rawData = dataLines.join("\n");
    // Reset per-event state for next SSE message
    currentEvent = "message";
    dataLines = [];

    if (eventType === "done" || eventType === "error") {
      receivedDoneOrError = true;
    }

    try {
      const parsed = JSON.parse(rawData);
      onEvent({ type: eventType, data: parsed });
    } catch {
      onEvent({ type: eventType, data: rawData });
    }
  };

  const processLine = (rawLine: string) => {
    // Strip trailing CR from CRLF line endings
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    // Blank line terminates an SSE event
    if (line === "") {
      dispatchEvent();
      return;
    }

    // Ignore SSE comments
    if (line.startsWith(":")) {
      return;
    }

    const colonIdx = line.indexOf(":");
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }

    if (field === "event") {
      currentEvent = value.trim() || "message";
    } else if (field === "data") {
      dataLines.push(value);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        abortedByClient = true;
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Normalize lone \r to \n only when not at chunk boundary (avoid splitting \r\n across chunks)
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        processLine(rawLine);
      }
    }

    // Flush trailing decoder bytes and any final buffered line/event when stream ends cleanly
    if (!abortedByClient) {
      buffer += decoder.decode();
      if (buffer.length > 0) {
        const trailingLines = buffer.split("\n");
        for (const rawLine of trailingLines) {
          processLine(rawLine);
        }
      }
      // Dispatch final event even if server omitted trailing blank line
      if (dataLines.length > 0) {
        dispatchEvent();
      }
    }

    if (!abortedByClient && !receivedDoneOrError) {
      onEvent({
        type: "error",
        data: {
          errorCode: "STREAM_INTERRUPTED",
          message: "Generation interrupted. The response may be incomplete.",
          retryable: true,
        },
      });
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    if (!abortedByClient && !signal?.aborted) {
      throw err;
    }
  } finally {
    if (signal) {
      signal.removeEventListener("abort", handleAbort);
    }
    try {
      await reader.cancel().catch(() => {});
    } catch {}
    reader.releaseLock();
  }
}

export async function streamChatMessage(
  token: string,
  payload: { question: string; itemId?: string; conversationId?: string },
  onEvent: (event: { type: string; data: any }) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    let errorMsg = `Server error ${response.status}`;
    let errorCode = "UNKNOWN_ERROR";
    let correlationId: string | undefined;
    try {
      const errJson = await response.json();
      errorMsg = errJson.message || errJson.error || errorMsg;
      errorCode = errJson.errorCode || (response.status === 409 ? "DUPLICATE_REQUEST" : "UNKNOWN_ERROR");
      correlationId = errJson.correlationId;
    } catch {}
    const err: any = new Error(errorMsg);
    err.errorCode = errorCode;
    err.statusCode = response.status;
    err.correlationId = correlationId;
    throw err;
  }

  await parseSseStream(response, onEvent, signal);
}

export async function streamAgentTask(
  token: string,
  payload: { prompt: string; itemId?: string; collectionId?: string; conversationId?: string },
  onEvent: (event: { type: string; data: any }) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(`${API_BASE}/api/agent/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    let errorMsg = `Server error ${response.status}`;
    let errorCode = "UNKNOWN_ERROR";
    let correlationId: string | undefined;
    try {
      const errJson = await response.json();
      errorMsg = errJson.message || errJson.error || errorMsg;
      errorCode = errJson.errorCode || (response.status === 409 ? "DUPLICATE_REQUEST" : "UNKNOWN_ERROR");
      correlationId = errJson.correlationId;
    } catch {}
    const err: any = new Error(errorMsg);
    err.errorCode = errorCode;
    err.statusCode = response.status;
    err.correlationId = correlationId;
    throw err;
  }

  await parseSseStream(response, onEvent, signal);
}

export async function createConversation(token: string, title?: string): Promise<Conversation> {
  const response = await api.post<{ success: boolean; conversation: Conversation }>(
    "/api/chat/conversations",
    { title },
    { headers: authHeaders(token) }
  );
  return response.data.conversation;
}

export async function listConversations(token: string): Promise<Conversation[]> {
  const response = await api.get<{ success: boolean; conversations: Conversation[] }>(
    "/api/chat/conversations",
    { headers: authHeaders(token) }
  );
  return response.data.conversations;
}

export async function getConversationMessages(
  token: string,
  id: string
): Promise<{ conversation: Conversation; messages: DBMessage[] }> {
  const response = await api.get<{
    success: boolean;
    conversation: Conversation;
    messages: DBMessage[];
  }>(`/api/chat/conversations/${id}`, {
    headers: authHeaders(token),
  });
  return { conversation: response.data.conversation, messages: response.data.messages };
}

export async function renameConversation(
  token: string,
  id: string,
  title: string
): Promise<Conversation> {
  const response = await api.patch<{ success: boolean; conversation: Conversation }>(
    `/api/chat/conversations/${id}`,
    { title },
    { headers: authHeaders(token) }
  );
  return response.data.conversation;
}

export async function deleteConversation(token: string, id: string): Promise<void> {
  await api.delete(`/api/chat/conversations/${id}`, {
    headers: authHeaders(token),
  });
}
