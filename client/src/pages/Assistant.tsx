import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@clerk/react";
import MarkdownRenderer from "../components/MarkdownRenderer";
import {
  Bot,
  Send,
  Loader2,
  Sparkles,
  AlertTriangle,
  X,
  Filter,
  BookOpen,
  Copy,
  Check,
  RefreshCw,
  User,
  Plus,
  Search,
  MoreVertical,
  Edit3,
  Trash2,
  Menu,
  ChevronLeft,
  ChevronDown,
  FileText,
  Link as LinkIcon,
  Terminal,
  Globe,
  Brain,
  Zap,
  Square,
} from "lucide-react";
import type { Conversation, KnowledgeItem, AgentStep } from "../lib/itemsApi";
import {
  deleteConversation,
  getConversationMessages,
  getItem,
  listConversations,
  listItems,
  renameConversation,
  streamChatMessage,
  streamAgentTask,
} from "../lib/itemsApi";
import MemoryManagerModal from "../components/MemoryManagerModal";
import ModalFrame from "../components/ModalFrame";
import { getSafeExternalUrl } from "../lib/urlSafety";

export interface MessageUI {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  currentAction?: string;
  timestamp: string;
  agentSteps?: AgentStep[];
  sources?: { title: string; text: string; url?: string; score?: number; type?: string; domain?: string }[];
  telemetry?: any;
  agentRunId?: string;
  statusNotice?: string;
}

function CodeBlock({ language, value }: { language: string; value: string }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  }

  return (
    <div className="my-3 rounded-xl border border-white/10 bg-[#0a0b0f] overflow-hidden font-mono text-xs shadow-xl">
      <div className="flex items-center justify-between bg-white/[0.04] px-4 py-2 border-b border-white/[0.08] text-gray-400">
        <span className="text-[11px] font-semibold uppercase text-violet-300 flex items-center gap-1.5 font-mono">
          <Terminal className="w-3.5 h-3.5 text-violet-400" /> {language || "code"}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] hover:text-white px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 transition cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" /> Copied!
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" /> Copy
            </>
          )}
        </button>
      </div>
      <div className="p-4 overflow-x-auto text-gray-200 whitespace-pre font-mono">
        <code>{value}</code>
      </div>
    </div>
  );
}

function KnowledgeScopeDropdown({
  items,
  selectedItemId,
  onSelect,
}: {
  items: KnowledgeItem[];
  selectedItemId: string;
  onSelect: (id: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedItem = items.find((i) => i._id === selectedItemId);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 hover:border-violet-500/40 text-xs font-semibold text-gray-200 hover:text-white transition shadow-sm cursor-pointer max-w-[220px] truncate"
      >
        <Filter className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" />
        <span className="truncate max-w-[140px]">
          {selectedItem ? selectedItem.title : "All Knowledge"}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-gray-400 flex-shrink-0 ml-0.5" />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-64 rounded-xl bg-[#12141a] border border-white/10 shadow-2xl p-1.5 z-50 space-y-1 animate-fade-in max-h-60 overflow-y-auto">
          <button
            type="button"
            onClick={() => {
              onSelect("");
              setIsOpen(false);
            }}
            className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center gap-2 transition cursor-pointer ${
              !selectedItemId
                ? "bg-violet-600/20 text-violet-300 font-semibold"
                : "text-gray-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" />
            <span className="truncate">All Knowledge Base</span>
          </button>

          {items.map((item) => {
            const isSelected = item._id === selectedItemId;
            return (
              <button
                key={item._id}
                type="button"
                onClick={() => {
                  onSelect(item._id);
                  setIsOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center gap-2 transition cursor-pointer truncate ${
                  isSelected
                    ? "bg-violet-600/20 text-violet-300 font-semibold"
                    : "text-gray-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                {item.type === "pdf" ? (
                  <FileText className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" />
                ) : (
                  <LinkIcon className="w-3.5 h-3.5 text-sky-400 flex-shrink-0" />
                )}
                <span className="truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatTimeAgo(dateString?: string) {
  if (!dateString) return "";
  const date = new Date(dateString);
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export default function Assistant() {
  const { getToken } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedItemId = searchParams.get("itemId") || "";

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [convSearch, setConvSearch] = useState("");
  const [isLoadingConvs, setIsLoadingConvs] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const [editingConv, setEditingConv] = useState<Conversation | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [activeItem, setActiveItem] = useState<KnowledgeItem | null>(null);

  const [messages, setMessages] = useState<MessageUI[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [question, setQuestion] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [aiMode, setAiMode] = useState<"rag" | "agent">("rag");
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [deleteConvTarget, setDeleteConvTarget] = useState<Conversation | null>(null);
  const [isDeletingConv, setIsDeletingConv] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamSeqRef = useRef(0);
  const convLoadSeqRef = useRef(0);
  const isSubmittingRef = useRef(false);
  const activeConvIdRef = useRef<string | null>(null);
  // Tracks intentional local URL updates until React Router commits searchParams
  // so the back/forward sync effect never snaps back to the previous conversation.
  const pendingUrlSyncRef = useRef<string | null>(null);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  const samplePrompts = [
    "Summarize key insights from my uploaded documents.",
    "What are the main concepts in my recent study notes?",
    "Plan a structured study roadmap based on my knowledge base.",
    "Find connections between my documents and explain them.",
  ];

  function scrollToBottom() {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  async function loadMessagesForConv(convId: string, token: string) {
    const reqSeq = ++convLoadSeqRef.current;
    setIsLoadingMessages(true);
    try {
      const serverData = await getConversationMessages(token, convId);
      if (reqSeq !== convLoadSeqRef.current) return;
      const mapped: MessageUI[] = (serverData.messages || []).map((m) => ({
        id: m._id,
        role: m.role,
        content: m.content,
        sources: m.sources,
        agentSteps: m.agentSteps,
        agentRunId: m.agentRunId,
        telemetry: m.telemetry,
        timestamp: new Date(m.createdAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      }));
      setMessages(mapped);
    } catch (err: any) {
      if (reqSeq !== convLoadSeqRef.current) return;
      setError(err?.response?.data?.error || err?.message || "Failed to load conversation messages.");
    } finally {
      if (reqSeq === convLoadSeqRef.current) {
        setIsLoadingMessages(false);
      }
    }
  }

  function cancelActiveStream() {
    activeStreamSeqRef.current += 1;
    isSubmittingRef.current = false;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsAsking(false);
  }

  function updateActiveConversationId(convId: string | null, opts?: { replace?: boolean }) {
    activeConvIdRef.current = convId;
    pendingUrlSyncRef.current = convId ?? "__NEW__";
    setActiveConvId(convId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (convId) {
          next.set("conversation", convId);
        } else {
          next.delete("conversation");
        }
        return next;
      },
      { replace: Boolean(opts?.replace) }
    );
  }

  useEffect(() => {
    const initLoadSeq = convLoadSeqRef.current;
    async function initAssistantData() {
      try {
        setIsLoadingConvs(true);
        const token = await getToken();
        if (!token) return;

        const [fetchedConvs, fetchedItems] = await Promise.all([
          listConversations(token),
          listItems(token),
        ]);

        setConversations(fetchedConvs);
        setItems(fetchedItems);

        // If user clicked New Chat or picked a conversation while loading, don't override their choice
        if (convLoadSeqRef.current !== initLoadSeq || pendingUrlSyncRef.current !== null) {
          return;
        }

        const urlConvId = searchParams.get("conversation");
        const matchingConv = urlConvId ? fetchedConvs.find((c) => c._id === urlConvId) : null;

        if (matchingConv) {
          activeConvIdRef.current = matchingConv._id;
          setActiveConvId(matchingConv._id);
          await loadMessagesForConv(matchingConv._id, token);
        } else if (fetchedConvs.length > 0) {
          const firstId = fetchedConvs[0]._id;
          updateActiveConversationId(firstId, { replace: true });
          await loadMessagesForConv(firstId, token);
        } else if (urlConvId) {
          updateActiveConversationId(null, { replace: true });
        }
      } catch (err: any) {
        setError(err?.response?.data?.error || err?.message || "Failed to load assistant data.");
      } finally {
        setIsLoadingConvs(false);
      }
    }

    initAssistantData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getToken]);

  // Synchronize state when browser back/forward changes the conversation query parameter
  useEffect(() => {
    const urlConvId = searchParams.get("conversation");

    // Ignore transient URL lag while a local navigation (New Chat / select / stream start) is committing
    if (pendingUrlSyncRef.current !== null) {
      const target = pendingUrlSyncRef.current;
      const caughtUp = (target === "__NEW__" && !urlConvId) || target === urlConvId;
      if (caughtUp) {
        pendingUrlSyncRef.current = null;
      }
      return;
    }

    if (urlConvId && urlConvId !== activeConvIdRef.current) {
      const matching = conversations.find((c) => c._id === urlConvId);
      if (matching) {
        cancelActiveStream();
        activeConvIdRef.current = matching._id;
        setActiveConvId(matching._id);
        setMessages([]);
        setError(null);
        setLastFailedPrompt(null);
        getToken().then((token) => {
          if (token && activeConvIdRef.current === matching._id) {
            loadMessagesForConv(matching._id, token);
          }
        });
      }
    } else if (!urlConvId && activeConvIdRef.current !== null) {
      cancelActiveStream();
      convLoadSeqRef.current += 1;
      activeConvIdRef.current = null;
      setActiveConvId(null);
      setMessages([]);
      setIsLoadingMessages(false);
      setError(null);
      setLastFailedPrompt(null);
    }
  }, [searchParams, conversations, getToken]);

  useEffect(() => {
    async function loadTargetItem() {
      if (!selectedItemId) {
        setActiveItem(null);
        return;
      }
      try {
        const token = await getToken();
        if (!token) return;
        const item = await getItem(token, selectedItemId);
        setActiveItem(item);
      } catch {
        setActiveItem(null);
      }
    }
    loadTargetItem();
  }, [selectedItemId, getToken]);

  // Cancel ongoing streaming when unmounting
  useEffect(() => {
    return () => {
      activeStreamSeqRef.current += 1;
      convLoadSeqRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  async function handleSelectConversation(convId: string) {
    if (convId === activeConvIdRef.current && !error) return;
    cancelActiveStream();
    setMessages([]);
    setIsLoadingMessages(true);
    setError(null);
    setLastFailedPrompt(null);
    setMenuOpenId(null);
    setIsSidebarOpen(false);
    updateActiveConversationId(convId);
    const reqSeqSnapshot = convLoadSeqRef.current;
    try {
      const token = await getToken();
      if (convLoadSeqRef.current !== reqSeqSnapshot || activeConvIdRef.current !== convId) return;
      if (!token) {
        setIsLoadingMessages(false);
        setError("Authentication session expired. Please sign in again.");
        return;
      }
      await loadMessagesForConv(convId, token);
    } catch (err: any) {
      if (convLoadSeqRef.current !== reqSeqSnapshot) return;
      setIsLoadingMessages(false);
      setError(err?.response?.data?.error || err?.message || "Failed to switch conversation.");
    }
  }

  function handleNewChat() {
    cancelActiveStream();
    convLoadSeqRef.current += 1;
    setMessages([]);
    setQuestion("");
    setIsLoadingMessages(false);
    setError(null);
    setLastFailedPrompt(null);
    setMenuOpenId(null);
    setIsSidebarOpen(false);
    updateActiveConversationId(null);
  }

  async function handleDeleteConvConfirmed() {
    if (!deleteConvTarget || isDeletingConv) return;
    const convId = deleteConvTarget._id;
    try {
      setIsDeletingConv(true);
      setError(null);
      const token = await getToken();
      if (!token) {
        setError("Authentication session expired. Please sign in again.");
        return;
      }
      await deleteConversation(token, convId);
      const remaining = conversations.filter((c) => c._id !== convId);
      setConversations(remaining);
      setDeleteConvTarget(null);
      if (activeConvId === convId) {
        cancelActiveStream();
        if (remaining.length > 0) {
          updateActiveConversationId(remaining[0]._id);
          await loadMessagesForConv(remaining[0]._id, token);
        } else {
          handleNewChat();
        }
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to delete conversation.");
    } finally {
      setIsDeletingConv(false);
    }
  }

  async function handleSaveRename(e: FormEvent) {
    e.preventDefault();
    if (!editingConv || !renameTitle.trim()) return;
    try {
      setError(null);
      const token = await getToken();
      if (!token) {
        setError("Authentication session expired. Please sign in again.");
        return;
      }
      const updated = await renameConversation(token, editingConv._id, renameTitle.trim());
      setConversations((prev) =>
        prev.map((c) => (c._id === updated._id ? { ...c, title: updated.title } : c))
      );
      setEditingConv(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to rename conversation.");
    }
  }

  async function handleAsk(
    e?: FormEvent,
    overrideQuery?: string,
    isRegenerate: boolean = false,
    assistantIdToReplace?: string
  ) {
    if (e) e.preventDefault();
    const queryToSubmit = overrideQuery || question.trim();
    if (!queryToSubmit || isAsking || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    // Abort any previous stream and capture sequence ID so stale events cannot leak across switches
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const streamSeq = ++activeStreamSeqRef.current;
    const requestConvId = activeConvIdRef.current;
    const isStale = () => streamSeq !== activeStreamSeqRef.current;

    setError(null);
    setLastFailedPrompt(null);
    setIsAsking(true);
    if (!overrideQuery) setQuestion("");

    const token = await getToken();
    if (isStale()) return;
    if (!token) {
      isSubmittingRef.current = false;
      setError("Authentication session expired. Please sign in again.");
      setIsAsking(false);
      return;
    }

    const timestamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    let assistantMsgId = assistantIdToReplace;

    if (!isRegenerate) {
      const userMsgId = "user-" + Date.now();
      assistantMsgId = "asst-" + Date.now();

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: queryToSubmit, timestamp },
        { id: assistantMsgId!, role: "assistant", content: "", isStreaming: true, timestamp },
      ]);
    } else if (assistantIdToReplace) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantIdToReplace
            ? { ...m, content: "", isStreaming: true, currentAction: undefined, timestamp }
            : m
        )
      );
    }

    try {
      if (aiMode === "agent") {
        await streamAgentTask(
          token,
          {
            prompt: queryToSubmit,
            itemId: selectedItemId || undefined,
            collectionId: undefined,
            conversationId: requestConvId || undefined,
          },
          (event) => {
            if (isStale()) return;
            if (event.type === "agent_start") {
              if (event.data.conversationId && event.data.conversationId !== activeConvIdRef.current) {
                updateActiveConversationId(event.data.conversationId, { replace: true });
              }
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, agentRunId: event.data.agentRunId, currentAction: "Starting agent..." }
                    : m
                )
              );
            } else if (event.type === "agent_step") {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const existingSteps = m.agentSteps || [];
                  return {
                    ...m,
                    currentAction: event.data.status,
                    agentSteps: [
                      ...existingSteps,
                      {
                        stepIndex: event.data.iteration,
                        tool: event.data.tool,
                        statusSummary: event.data.status,
                      },
                    ],
                  };
                })
              );
            } else if (event.type === "agent_tool_start") {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const steps = [...(m.agentSteps || [])];
                  if (steps.length > 0) {
                    steps[steps.length - 1] = {
                      ...steps[steps.length - 1],
                      sanitizedInput: event.data.sanitizedInput,
                    };
                  }
                  return {
                    ...m,
                    currentAction: `Executing ${event.data.tool}...`,
                    agentSteps: steps,
                  };
                })
              );
            } else if (event.type === "agent_tool_result") {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const steps = [...(m.agentSteps || [])];
                  if (steps.length > 0) {
                    steps[steps.length - 1] = {
                      ...steps[steps.length - 1],
                      resultCount: event.data.resultCount,
                      latencyMs: event.data.latencyMs,
                    };
                  }
                  return { ...m, agentSteps: steps };
                })
              );
            } else if (event.type === "agent_evaluation") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        currentAction: `Evidence evaluated (${event.data.quality}, confidence ${Math.round(
                          (event.data.confidence || 0) * 100
                        )}%)...`,
                      }
                    : m
                )
              );
            } else if (event.type === "agent_final_token") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: (m.content || "") + event.data.token, currentAction: undefined }
                    : m
                )
              );
            } else if (event.type === "sources") {
              const formattedSources = (event.data.sources || []).map((s: any, idx: number) => {
                const matchedItem = items.find((i) => i._id === s.itemId);
                return {
                  title: matchedItem ? matchedItem.title : (s.title || `Source ${idx + 1}`),
                  text: s.text,
                  url: matchedItem?.originalUrl || s.url,
                  type: s.type,
                  domain: s.domain,
                };
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, sources: formattedSources }
                    : m
                )
              );
            } else if (event.type === "agent_complete") {
              const fallbackAns = typeof event.data?.finalAnswer === "string" ? event.data.finalAnswer : "";
              if (fallbackAns.trim()) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId && !m.content.trim()
                      ? { ...m, content: fallbackAns, currentAction: undefined }
                      : m
                  )
                );
              }
            } else if (event.type === "done") {
              if (event.data.conversationId && event.data.conversationId !== activeConvIdRef.current) {
                updateActiveConversationId(event.data.conversationId, { replace: true });
              }
              const doneAnswer =
                typeof event.data?.answer === "string"
                  ? event.data.answer
                  : typeof event.data?.finalAnswer === "string"
                    ? event.data.finalAnswer
                    : "";
              let wasEmptyFinal = false;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const resolvedContent = m.content.trim() ? m.content : doneAnswer.trim() ? doneAnswer : "";
                  if (!resolvedContent) {
                    wasEmptyFinal = true;
                    const errNotice = "No final answer was generated. Please retry this question.";
                    return {
                      ...m,
                      content: errNotice,
                      isStreaming: false,
                      currentAction: undefined,
                      statusNotice: errNotice,
                      telemetry: event.data.telemetry,
                    };
                  }
                  return {
                    ...m,
                    content: resolvedContent,
                    isStreaming: false,
                    currentAction: undefined,
                    telemetry: event.data.telemetry,
                  };
                })
              );
              if (wasEmptyFinal) {
                setLastFailedPrompt(queryToSubmit);
                setError("The agent retrieved sources but did not generate a final answer. Click Retry to try again.");
              }
              listConversations(token).then(setConversations).catch(() => {});
            } else if (event.type === "error") {
              const err: any = new Error(event.data.message || event.data.error || "Agent execution failed");
              err.errorCode = event.data.errorCode;
              throw err;
            }
          },
          controller.signal
        );
      } else {
        await streamChatMessage(
          token,
          {
            question: queryToSubmit,
            itemId: selectedItemId || undefined,
            conversationId: requestConvId || undefined,
          },
          (event) => {
            if (isStale()) return;
            if (event.type === "message_start") {
              if (event.data.conversationId && event.data.conversationId !== activeConvIdRef.current) {
                updateActiveConversationId(event.data.conversationId, { replace: true });
              }
            } else if (event.type === "token") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: (m.content || "") + event.data.token }
                    : m
                )
              );
            } else if (event.type === "sources") {
              const response = { sources: event.data.sources };
              const formattedSources = (response.sources || []).map((s: any, idx: number) => {
                const matchedItem = items.find((i) => i._id === s.itemId);
                return {
                  title: matchedItem ? matchedItem.title : (s.itemTitle || s.title || `Source ${idx + 1}`),
                  text: s.text,
                  url: matchedItem?.originalUrl || s.url,
                  type: s.type,
                  domain: s.domain,
                };
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, sources: formattedSources }
                    : m
                )
              );
            } else if (event.type === "done") {
              if (event.data.conversationId && event.data.conversationId !== activeConvIdRef.current) {
                updateActiveConversationId(event.data.conversationId, { replace: true });
              }
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, isStreaming: false, telemetry: event.data.telemetry }
                    : m
                )
              );
              listConversations(token).then(setConversations).catch(() => {});
            } else if (event.type === "error") {
              const err: any = new Error(event.data.message || event.data.error || "Chat streaming failed");
              err.errorCode = event.data.errorCode;
              throw err;
            }
          },
          controller.signal
        );
      }
    } catch (err: any) {
      if (isStale()) return;
      const isAbort =
        err.name === "AbortError" ||
        err.message === "The user aborted a request." ||
        err?.errorCode === "CLIENT_ABORTED";

      if (isAbort) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  isStreaming: false,
                  currentAction: undefined,
                  statusNotice: "Generation stopped.",
                }
              : m
          )
        );
      } else {
        const isInterrupted =
          err?.errorCode === "STREAM_INTERRUPTED" ||
          err?.message?.includes("interrupted");

        const notice = isInterrupted
          ? "Generation interrupted. The response may be incomplete."
          : (err.message || "Failed to generate response.");

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  isStreaming: false,
                  currentAction: undefined,
                  statusNotice: notice,
                  content: m.content.trim() ? m.content : notice,
                }
              : m
          )
        );
        setLastFailedPrompt(queryToSubmit);
        setError(err?.response?.data?.message || err?.message || "Unable to generate response.");
      }
    } finally {
      if (!isStale()) {
        isSubmittingRef.current = false;
        setIsAsking(false);
      }
    }
  }


  function handleRegenerate(assistantId: string) {
    const assistantIndex = messages.findIndex((m) => m.id === assistantId);
    if (assistantIndex > 0 && messages[assistantIndex - 1].role === "user") {
      const userPrompt = messages[assistantIndex - 1].content;
      handleAsk(undefined, userPrompt, true, assistantId);
    }
  }

  function handleSelectItemFilter(id: string) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) {
        next.set("itemId", id);
      } else {
        next.delete("itemId");
      }
      return next;
    });
  }

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(convSearch.toLowerCase())
  );

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] md:h-[calc(100vh-6rem)] max-w-7xl mx-auto animate-fade-in gap-4 relative">
      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-40 lg:hidden"
        />
      )}

      {/* Conversations Sidebar */}
      <aside
        className={`fixed lg:relative top-20 bottom-24 left-4 lg:top-0 lg:bottom-0 lg:left-0 z-40 w-72 glass-card rounded-2xl flex flex-col p-4 space-y-3.5 border border-white/[0.08] transition-transform duration-300 ${
          isSidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={handleNewChat}
            className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold text-xs shadow-lg shadow-violet-950/40 transition cursor-pointer border border-white/10"
          >
            <Plus className="w-4 h-4" /> New Chat
          </button>
          <button
            type="button"
            onClick={() => setIsSidebarOpen(false)}
            aria-label="Close conversations sidebar"
            className="lg:hidden p-2 text-gray-400 hover:text-white cursor-pointer rounded-lg hover:bg-white/5"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            aria-label="Search past conversations"
            value={convSearch}
            onChange={(e) => setConvSearch(e.target.value)}
            placeholder="Search past chats..."
            className="w-full glass-input rounded-xl text-xs text-gray-200 pl-8 pr-3 py-2 placeholder-gray-500"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
          {isLoadingConvs ? (
            <div className="flex flex-col items-center justify-center h-32 gap-2 text-gray-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-violet-400" />
              <span>Loading history...</span>
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="text-center py-8 text-xs text-gray-500">
              {convSearch ? "No matching chats" : "No past conversations"}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isActive = conv._id === activeConvId;
              const isMenuOpen = menuOpenId === conv._id;

              return (
                <div
                  key={conv._id}
                  className={`group relative flex items-center justify-between p-2.5 rounded-xl border text-xs transition-all ${
                    isActive
                      ? "bg-violet-600/20 border-violet-500/30 text-white font-semibold shadow-sm"
                      : "bg-white/[0.03] hover:bg-white/[0.06] border-transparent text-gray-300"
                  }`}
                >
                  <button onClick={() => handleSelectConversation(conv._id)} className="flex-1 min-w-0 text-left flex flex-col cursor-pointer">
                    <span className="truncate pr-2">{conv.title}</span>
                    <span className="text-[10px] text-gray-500 font-mono">
                      {formatTimeAgo(conv.lastMessageAt || conv.createdAt)}
                    </span>
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      aria-label={`Conversation options for ${conv.title}`}
                      aria-expanded={isMenuOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpenId(isMenuOpen ? null : conv._id);
                      }}
                      className="p-1 text-gray-400 hover:text-white rounded lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>

                    {isMenuOpen && (
                      <div className="absolute right-0 top-6 z-50 w-32 bg-[#12141a] border border-white/10 rounded-xl shadow-2xl p-1 text-xs space-y-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingConv(conv);
                            setRenameTitle(conv.title);
                            setMenuOpenId(null);
                          }}
                          className="w-full text-left px-2 py-1.5 hover:bg-white/10 text-gray-300 hover:text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3 text-violet-400" /> Rename
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteConvTarget(conv);
                            setMenuOpenId(null);
                          }}
                          className="w-full text-left px-2 py-1.5 hover:bg-rose-500/20 text-rose-400 rounded-lg flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3 text-rose-400" /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Workspace */}
      <main className="flex-1 flex flex-col min-w-0 h-full space-y-2.5 sm:space-y-3">
        {/* Top Controls Bar */}
        <div className="relative z-30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 glass-card p-3 sm:p-4 rounded-2xl border border-white/[0.08] flex-shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Open conversations sidebar"
              className="lg:hidden p-2 text-gray-300 hover:text-white rounded-xl bg-white/5 border border-white/10 cursor-pointer flex-shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="p-2 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 flex-shrink-0">
              <Bot className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-xs sm:text-base font-bold text-white tracking-tight flex items-center gap-2 truncate">
                {activeConvId
                  ? conversations.find((c) => c._id === activeConvId)?.title || "AetherOS Assistant"
                  : "AI Assistant"}
              </h1>
              <p className="text-[10px] sm:text-[11px] text-gray-400 truncate">
                AI grounded with personal knowledge.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Mode Switcher */}
            <div className="flex items-center p-1 rounded-xl bg-black/40 border border-white/10 text-xs font-semibold flex-1 sm:flex-initial justify-between" role="group" aria-label="Assistant mode">
              <button
                type="button"
                aria-pressed={aiMode === "agent"}
                onClick={() => setAiMode("agent")}
                className={`flex-1 sm:flex-initial px-2 sm:px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs ${
                  aiMode === "agent" ? "bg-violet-600 text-white shadow-md shadow-violet-900/30 font-bold" : "text-gray-400 hover:text-white"
                }`}
              >
                <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> Agent Mode
              </button>
              <button
                type="button"
                aria-pressed={aiMode === "rag"}
                onClick={() => setAiMode("rag")}
                className={`flex-1 sm:flex-initial px-2 sm:px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs ${
                  aiMode === "rag" ? "bg-violet-600 text-white shadow-md shadow-violet-900/30 font-bold" : "text-gray-400 hover:text-white"
                }`}
              >
                <Brain className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> Direct RAG
              </button>
            </div>

            <KnowledgeScopeDropdown items={items} selectedItemId={selectedItemId} onSelect={handleSelectItemFilter} />

            <button
              type="button"
              onClick={() => setIsMemoryModalOpen(true)}
              aria-label="Manage long-term memory"
              title="Manage Long-Term Memory"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-violet-500/30 bg-violet-600/10 hover:bg-violet-600/20 text-violet-300 hover:text-white text-xs font-semibold transition cursor-pointer"
            >
              <Brain className="w-3.5 h-3.5 text-violet-400" />
              <span className="hidden sm:inline">Memory</span>
            </button>
          </div>
        </div>

        {/* Item Scope Banner */}
        {selectedItemId && (
          <div className="flex items-center justify-between gap-2 bg-violet-950/30 border border-violet-500/30 p-2 sm:p-2.5 rounded-xl text-xs text-violet-200 flex-shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" />
              <span className="truncate">
                Scope: <strong className="text-white">{activeItem ? activeItem.title : selectedItemId}</strong>
              </span>
            </div>
            <button onClick={() => handleSelectItemFilter("")} className="flex items-center gap-1 text-violet-300 hover:text-white px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 transition cursor-pointer flex-shrink-0">
              <X className="w-3 h-3" /> Clear
            </button>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-200 flex-shrink-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-400" />
            <div className="flex-1 min-w-0">
              <p className="font-semibold">Assistant Error</p>
              <p className="text-[11px] text-rose-300/80 mt-0.5 break-words">{error}</p>
            </div>
            {lastFailedPrompt && !isAsking && (
              <button
                type="button"
                onClick={() => handleAsk(undefined, lastFailedPrompt)}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-semibold transition cursor-pointer flex-shrink-0"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setLastFailedPrompt(null);
              }}
              aria-label="Dismiss error"
              className="text-rose-200 hover:text-white cursor-pointer flex-shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Messages Scroll Area */}
        <div className="flex-1 glass-card rounded-2xl p-3 sm:p-6 overflow-y-auto border border-white/[0.08] space-y-4 sm:space-y-5">
          {isLoadingMessages && messages.length === 0 && (
            <div className="flex flex-col items-center justify-center min-h-[45vh] text-center space-y-3 text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
              <p className="text-xs sm:text-sm font-medium">Loading conversation...</p>
            </div>
          )}

          {!isLoadingMessages && messages.length === 0 && (
            <div className="flex flex-col items-center justify-center min-h-[45vh] text-center space-y-4 sm:space-y-5 animate-fade-in py-6 sm:py-8">
              <div className="p-3.5 sm:p-4 rounded-3xl bg-violet-600/15 border border-violet-500/30 text-violet-400 shadow-xl shadow-violet-950/30">
                <Zap className="w-8 h-8 sm:w-10 sm:h-10" />
              </div>
              <div>
                <h2 className="text-lg sm:text-2xl font-extrabold text-white tracking-tight">AI Knowledge Assistant</h2>
                <p className="text-xs sm:text-sm text-gray-400 mt-1 max-w-md">
                  Ask questions grounded in your ingested PDFs, websites, and notes with source attribution.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-2xl w-full pt-2 sm:pt-3">
                {samplePrompts.map((prompt, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setQuestion(prompt);
                      handleAsk(undefined, prompt);
                    }}
                    className="glass-card p-2.5 sm:p-3 rounded-xl border border-white/[0.07] hover:border-violet-500/40 text-left text-xs text-gray-300 hover:text-white transition flex items-center justify-between group cursor-pointer"
                  >
                    <span className="truncate pr-2">{prompt}</span>
                    <Sparkles className="w-3.5 h-3.5 text-violet-400 group-hover:scale-110 transition-transform flex-shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`flex items-start gap-2.5 sm:gap-3 animate-fade-in ${msg.role === "user" ? "flex-row-reverse" : "flex-row"}`}>
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center flex-shrink-0 text-xs font-bold shadow-md ${msg.role === "user" ? "bg-violet-600 text-white" : "bg-black/60 border border-violet-500/30 text-violet-300"}`}>
                {msg.role === "user" ? <User className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Bot className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-violet-400" />}
              </div>

              <div className={`max-w-[88%] sm:max-w-[78%] rounded-2xl p-3 sm:p-4 shadow-xl text-xs sm:text-sm leading-relaxed space-y-2.5 sm:space-y-3 min-w-0 ${msg.role === "user" ? "bg-gradient-to-br from-violet-600 to-indigo-600 text-white rounded-tr-none" : "glass-card border border-white/[0.08] text-gray-200 rounded-tl-none"}`}>
                {/* Agent Multi-step Plan Execution Log */}
                {msg.agentSteps && msg.agentSteps.length > 0 && (
                  <div className="p-2.5 sm:p-3 rounded-xl bg-black/40 border border-violet-500/30 text-xs space-y-2 mb-2">
                    <span className="font-semibold text-violet-300 flex items-center gap-1.5 font-mono">
                      <Zap className="w-3.5 h-3.5 text-violet-400" /> Plan Execution ({msg.agentSteps.length} Steps)
                    </span>
                    <div className="space-y-1.5 pt-1">
                      {msg.agentSteps.map((step) => (
                        <div key={step.stepIndex} className="text-[11px] text-gray-300 flex items-start gap-2 bg-white/5 p-2 rounded-lg min-w-0">
                          <span className="font-bold text-violet-400 flex-shrink-0">Step {step.stepIndex}:</span>
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-gray-200 uppercase tracking-wider">{step.tool}</span>
                            {step.statusSummary ? ` - ${step.statusSummary}` : step.thought ? ` - ${step.thought}` : ""}
                            {step.sanitizedInput && (
                              <p className="text-[10px] text-violet-300 font-mono mt-0.5 break-words">
                                Input: {step.sanitizedInput}
                              </p>
                            )}
                            {step.resultSummary && (
                              <p className="text-[10px] text-gray-400 italic mt-0.5 break-words">{step.resultSummary}</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live Agent Action Indicator */}
                {msg.isStreaming && msg.currentAction && (
                  <div className="flex items-center gap-2 p-2 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-300 text-xs font-mono animate-pulse mb-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400 flex-shrink-0" />
                    <span className="truncate">{msg.currentAction}</span>
                  </div>
                )}

                <div className="prose prose-invert max-w-none text-xs sm:text-sm leading-relaxed break-words overflow-hidden">
                  <MarkdownRenderer
                    content={msg.content || (msg.isStreaming ? (msg.currentAction ? "" : "Synthesizing response...") : "")}
                    renderCodeBlock={(language, value) => <CodeBlock language={language} value={value} />}
                  />
                </div>

                {/* Status Notice (Abort or Interrupted Notice) */}
                {msg.statusNotice && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5 rounded-xl font-medium">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <span>{msg.statusNotice}</span>
                  </div>
                )}

                {/* Sources Footnote */}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] space-y-1 text-xs text-gray-400">
                    <span className="font-semibold text-gray-300 block mb-1">Grounded Sources:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.sources.map((s, idx) => {
                        const safeHref = getSafeExternalUrl(s.url);
                        const isWeb = s.type === "web" || Boolean(safeHref);
                        const icon = isWeb ? (
                          <Globe className="w-3 h-3 text-sky-400 flex-shrink-0" />
                        ) : (
                          <BookOpen className="w-3 h-3 text-violet-400 flex-shrink-0" />
                        );
                        return safeHref ? (
                          <a
                            key={idx}
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2 py-0.5 rounded-lg bg-white/[0.04] hover:bg-sky-500/10 text-gray-300 hover:text-sky-300 border border-white/[0.08] hover:border-sky-500/30 text-[10px] flex items-center gap-1 max-w-full truncate transition"
                          >
                            {icon}
                            <span className="truncate">{s.title}</span>
                          </a>
                        ) : (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[10px] flex items-center gap-1 max-w-full truncate"
                          >
                            {icon}
                            <span className="truncate">{s.title}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Telemetry Badge & Timestamp */}
                <div className="flex items-center justify-between text-[10px] text-gray-400 pt-1 font-mono">
                  <div className="flex items-center gap-2">
                    <span>{msg.timestamp}</span>
                    {msg.telemetry && (
                      <span className="text-gray-500">
                        • {((msg.telemetry.totalLatencyMs || 0) / 1000).toFixed(1)}s • {msg.telemetry.totalTokens || 0} tok
                      </span>
                    )}
                  </div>
                  {msg.role === "assistant" && !msg.isStreaming && (
                    <button onClick={() => handleRegenerate(msg.id)} className="flex items-center gap-1 hover:text-white transition cursor-pointer font-sans">
                      <RefreshCw className="w-3 h-3" /> Regenerate
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <form onSubmit={handleAsk} className="glass-card p-2 sm:p-2.5 rounded-2xl border border-white/[0.08] flex items-center gap-2 flex-shrink-0">
          <input
            type="text"
            aria-label="Ask a question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={aiMode === "agent" ? "Ask Agent to plan and synthesize..." : "Ask about your documents..."}
            className="flex-1 min-w-0 bg-transparent px-2.5 py-1.5 text-xs sm:text-sm text-white placeholder-gray-500 outline-none"
          />
          {isAsking ? (
            <button
              type="button"
              onClick={() => {
                cancelActiveStream();
                setMessages((prev) =>
                  prev.map((m) =>
                    m.isStreaming
                      ? { ...m, isStreaming: false, currentAction: undefined, statusNotice: "Generation stopped." }
                      : m
                  )
                );
              }}
              aria-label="Stop generation"
              title="Stop Generation"
              className="px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-rose-600/80 hover:bg-rose-600 text-white font-medium text-xs sm:text-sm shadow-md shadow-rose-950/30 transition-all cursor-pointer flex items-center gap-1.5 border border-white/10 flex-shrink-0"
            >
              <Square className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-white" /> Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!question.trim()}
              aria-label="Send message"
              className="px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-medium text-xs sm:text-sm shadow-md shadow-violet-900/30 transition-all cursor-pointer flex items-center gap-1.5 border border-white/10 flex-shrink-0"
            >
              <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          )}
        </form>

      </main>

      {/* Rename Modal */}
      {editingConv && (
        <ModalFrame onClose={() => setEditingConv(null)} ariaLabel="Rename Conversation" maxWidthClass="max-w-md">
          <div className="glass-card w-full rounded-2xl p-4 sm:p-6 shadow-2xl border border-white/10 max-h-[90vh] overflow-y-auto">
            <h2 className="text-sm sm:text-base font-bold text-white mb-4">Rename Conversation</h2>
            <form onSubmit={handleSaveRename} className="space-y-4">
              <label htmlFor="rename-conv-input" className="sr-only">Conversation title</label>
              <input
                id="rename-conv-input"
                required
                maxLength={120}
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
                className="w-full glass-input rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingConv(null)} className="px-3.5 py-2 rounded-xl bg-white/10 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-violet-600 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer">
                  Save Title
                </button>
              </div>
            </form>
          </div>
        </ModalFrame>
      )}

      {/* Delete Conversation Confirmation Modal */}
      {deleteConvTarget && (
        <ModalFrame onClose={() => setDeleteConvTarget(null)} ariaLabel="Delete Conversation" maxWidthClass="max-w-md">
          <div className="glass-card w-full rounded-2xl p-4 sm:p-6 shadow-2xl border border-white/10 space-y-4">
            <h2 className="text-sm sm:text-base font-bold text-white">Delete Conversation</h2>
            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
              Delete <span className="font-semibold text-white">&ldquo;{deleteConvTarget.title}&rdquo;</span>? All messages in this conversation will be permanently removed.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingConv}
                onClick={() => setDeleteConvTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-white/10 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingConv}
                onClick={handleDeleteConvConfirmed}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {isDeletingConv && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </ModalFrame>
      )}

      {isMemoryModalOpen && (
        <MemoryManagerModal onClose={() => setIsMemoryModalOpen(false)} />
      )}
    </div>
  );
}
