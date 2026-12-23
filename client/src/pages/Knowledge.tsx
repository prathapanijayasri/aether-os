import { useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent, FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@clerk/react";
import {
  AlertTriangle,
  Bot,
  Check,
  Edit3,
  ExternalLink,
  FileText,
  Link as LinkIcon,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
  Folder,
  FolderPlus,
  Tag as TagIcon,
  Search,
  Sparkles,
  HelpCircle,
  BookOpen,
  FolderInput,
  Layers,
  RotateCcw,
  SlidersHorizontal,
  Video,
  Code2,
  Network,
  RefreshCw,
} from "lucide-react";
import type { KnowledgeItem, Collection, FlashcardSet, Quiz, Note, SearchMode, HybridSearchResult } from "../lib/itemsApi";
import {
  deleteItem,
  listItems,
  saveLink,
  updateItemTitle,
  updateItemTags,
  uploadPdf,
  retryItem,
  listCollections,
  deleteCollection,
  assignItemCollection,
  generateFlashcards,
  generateQuiz,
  generateStudyNotes,
  listFlashcardSets,
  listQuizzes,
  listNotes,
  performSearch,
} from "../lib/itemsApi";
import { getSafeExternalUrl } from "../lib/urlSafety";

import FlashcardsModal from "../components/FlashcardsModal";
import QuizModal from "../components/QuizModal";
import StudyNoteModal from "../components/StudyNoteModal";
import CollectionModal from "../components/CollectionModal";
import KnowledgeGraphModal from "../components/KnowledgeGraphModal";
import ModalFrame from "../components/ModalFrame";

type DialogMode = "link" | "upload" | null;
type StudyTab = "flashcards" | "quizzes" | "notes";

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 4000;
const MAX_POLL_ATTEMPTS = 20;

function validatePdfFile(file: File): string | null {
  const hasPdfExt = file.name.toLowerCase().endsWith(".pdf");
  const validMime = !file.type || file.type === "application/pdf";
  if (!hasPdfExt || !validMime) {
    return "Only PDF files (.pdf) are supported.";
  }
  if (file.size === 0) {
    return "The selected PDF file is empty.";
  }
  if (file.size > MAX_PDF_BYTES) {
    return `PDF exceeds the 50 MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB selected).`;
  }
  return null;
}

export default function Knowledge() {
  const { getToken } = useAuth();
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [unfilteredTotalCount, setUnfilteredTotalCount] = useState<number | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<SearchMode>("hybrid");
  const [searchResults, setSearchResults] = useState<HybridSearchResult[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pollLimitReached, setPollLimitReached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadFileValue, setUploadFileValue] = useState<File | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCollectionTarget, setDeleteCollectionTarget] = useState<Collection | null>(null);
  const [isDeletingCollection, setIsDeletingCollection] = useState(false);
  const [retryingItemId, setRetryingItemId] = useState<string | null>(null);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);

  // Tag Editor modal state
  const [tagTarget, setTagTarget] = useState<KnowledgeItem | null>(null);
  const [tagDrafts, setTagDrafts] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState("");
  const [isSavingTags, setIsSavingTags] = useState(false);

  // Saved Study Materials state
  const [showStudyLibrary, setShowStudyLibrary] = useState(false);
  const [studyTab, setStudyTab] = useState<StudyTab>("flashcards");
  const [savedFlashcards, setSavedFlashcards] = useState<FlashcardSet[]>([]);
  const [savedQuizzes, setSavedQuizzes] = useState<Quiz[]>([]);
  const [savedNotes, setSavedNotes] = useState<Note[]>([]);
  const [isLoadingStudy, setIsLoadingStudy] = useState(false);
  const [studyError, setStudyError] = useState<string | null>(null);

  // Active AI Modal states
  const [activeFlashcardSet, setActiveFlashcardSet] = useState<FlashcardSet | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [showCreateCollectionModal, setShowCreateCollectionModal] = useState(false);
  const [moveItemTarget, setMoveItemTarget] = useState<KnowledgeItem | null>(null);
  const [generatingAIKey, setGeneratingAIKey] = useState<string | null>(null);

  const [allTags, setAllTags] = useState<string[]>([]);
  const [showKnowledgeGraphModal, setShowKnowledgeGraphModal] = useState(false);

  const pollAttemptsRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const getTokenOrThrow = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error("Your session expired. Please sign in again.");
    return token;
  }, [getToken]);

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      try {
        if (silent) {
          setIsRefreshing(true);
        } else {
          setIsLoading(true);
        }
        setError(null);
        const token = await getTokenOrThrow();
        const [fetchedItems, fetchedCollections] = await Promise.all([
          listItems(token, {
            collectionId: selectedCollectionId || undefined,
            tag: selectedTag || undefined,
          }),
          listCollections(token),
        ]);
        if (!isMountedRef.current) return;
        setItems(fetchedItems);
        setCollections(fetchedCollections);

        if (!selectedCollectionId && !selectedTag) {
          setUnfilteredTotalCount(fetchedItems.length);
        }
        if (!selectedTag) {
          const tagSet = new Set<string>();
          fetchedItems.forEach((item) => {
            item.tags?.forEach((t) => tagSet.add(t));
          });
          setAllTags(Array.from(tagSet));
        }
      } catch (err: any) {
        if (!isMountedRef.current) return;
        setError(err?.response?.data?.error || err?.message || "Failed to load knowledge data.");
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [getTokenOrThrow, selectedCollectionId, selectedTag]
  );

  const refreshCollectionsOnly = useCallback(async () => {
    try {
      const token = await getTokenOrThrow();
      const fetchedCollections = await listCollections(token);
      if (isMountedRef.current) setCollections(fetchedCollections);
    } catch {
      // Non-fatal sidebar count refresh
    }
  }, [getTokenOrThrow]);

  const loadStudyMaterials = useCallback(async () => {
    try {
      setIsLoadingStudy(true);
      setStudyError(null);
      const token = await getTokenOrThrow();
      const [cards, quizzes, notes] = await Promise.all([
        listFlashcardSets(token),
        listQuizzes(token),
        listNotes(token),
      ]);
      if (!isMountedRef.current) return;
      setSavedFlashcards(cards);
      setSavedQuizzes(quizzes);
      setSavedNotes(notes);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setStudyError(err?.response?.data?.error || err?.message || "Failed to load saved study materials.");
    } finally {
      if (isMountedRef.current) setIsLoadingStudy(false);
    }
  }, [getTokenOrThrow]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Bounded automatic polling while any item is pending or processing
  const hasActiveProcessing = items.some((i) => i.status === "pending" || i.status === "processing");
  useEffect(() => {
    if (!hasActiveProcessing) {
      pollAttemptsRef.current = 0;
      setPollLimitReached(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      if (pollAttemptsRef.current >= MAX_POLL_ATTEMPTS) {
        if (isMountedRef.current) setPollLimitReached(true);
        return;
      }
      pollAttemptsRef.current += 1;
      await loadData({ silent: true });
    }, POLL_INTERVAL_MS);

    return () => window.clearTimeout(timer);
  }, [hasActiveProcessing, items, loadData]);

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim() || isSearching) {
      if (!searchQuery.trim()) setSearchResults(null);
      return;
    }

    try {
      setIsSearching(true);
      setError(null);
      const token = await getTokenOrThrow();
      const res = await performSearch(token, searchQuery.trim(), searchMode);
      setSearchResults(res.results);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Search failed. Please try again.");
    } finally {
      setIsSearching(false);
    }
  }

  async function handleAddLink(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    const safeUrl = getSafeExternalUrl(linkUrl.trim());
    if (!safeUrl) {
      setError("Please enter a valid http:// or https:// URL.");
      return;
    }

    try {
      setIsSubmitting(true);
      setError(null);
      const token = await getTokenOrThrow();
      const item = await saveLink(token, {
        url: safeUrl,
        title: linkTitle.trim() || undefined,
        collectionId: selectedCollectionId || undefined,
      });
      pollAttemptsRef.current = 0;
      setPollLimitReached(false);
      setItems((current) => [item, ...current]);
      if (!selectedCollectionId && !selectedTag) {
        setUnfilteredTotalCount((c) => (c !== null ? c + 1 : null));
      }
      setLinkUrl("");
      setLinkTitle("");
      setDialogMode(null);
      refreshCollectionsOnly();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to save link.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function applySelectedPdf(file: File | null) {
    if (!file) {
      setUploadFileValue(null);
      setUploadError(null);
      return;
    }
    const validationError = validatePdfFile(file);
    if (validationError) {
      setUploadFileValue(null);
      setUploadError(validationError);
      return;
    }
    setUploadError(null);
    setUploadFileValue(file);
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.pdf$/i, ""));
    }
  }

  function handlePdfDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDraggingPdf(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    applySelectedPdf(file);
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    if (!uploadFileValue) {
      setUploadError("Please choose a valid PDF file to upload.");
      return;
    }
    const validationError = validatePdfFile(uploadFileValue);
    if (validationError) {
      setUploadError(validationError);
      return;
    }

    try {
      setIsSubmitting(true);
      setUploadError(null);
      setError(null);
      const token = await getTokenOrThrow();
      const formData = new FormData();
      formData.append("file", uploadFileValue);
      if (uploadTitle.trim()) formData.append("title", uploadTitle.trim());
      if (selectedCollectionId) formData.append("collectionId", selectedCollectionId);

      const item = await uploadPdf(token, formData);
      pollAttemptsRef.current = 0;
      setPollLimitReached(false);
      setItems((current) => [item, ...current]);
      if (!selectedCollectionId && !selectedTag) {
        setUnfilteredTotalCount((c) => (c !== null ? c + 1 : null));
      }
      setUploadTitle("");
      setUploadFileValue(null);
      setDialogMode(null);
      refreshCollectionsOnly();
    } catch (err: any) {
      // If backend saved the item as failed (503 queue failure), surface it so the user retries instead of re-uploading a duplicate
      const savedItem = err?.response?.data?.data as KnowledgeItem | undefined;
      if (err?.response?.status === 503 && savedItem?._id) {
        setItems((current) =>
          current.some((entry) => entry._id === savedItem._id)
            ? current.map((entry) => (entry._id === savedItem._id ? savedItem : entry))
            : [savedItem, ...current]
        );
        setUploadTitle("");
        setUploadFileValue(null);
        setDialogMode(null);
        setError(
          err?.response?.data?.error ||
            "File was saved, but background processing could not be queued. Click Retry on the document."
        );
        refreshCollectionsOnly();
      } else if (err?.code === "ECONNABORTED") {
        setUploadError(
          "Upload request timed out after 30s. Refresh your library before trying again to avoid creating a duplicate item."
        );
      } else {
        setUploadError(err?.response?.data?.error || err?.message || "Failed to upload PDF.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRetry(itemId: string) {
    if (retryingItemId) return;
    try {
      setRetryingItemId(itemId);
      setError(null);
      const token = await getTokenOrThrow();
      const updated = await retryItem(token, itemId);
      pollAttemptsRef.current = 0;
      setPollLimitReached(false);
      setItems((current) => current.map((e) => (e._id === itemId ? updated : e)));
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to retry document processing.");
    } finally {
      setRetryingItemId(null);
    }
  }

  async function handleSaveTitle(item: KnowledgeItem) {
    if (!editingTitle.trim()) return;
    try {
      setError(null);
      const token = await getTokenOrThrow();
      const updated = await updateItemTitle(token, item._id, editingTitle.trim());
      setItems((current) => current.map((entry) => (entry._id === item._id ? updated : entry)));
      setEditingId(null);
      setEditingTitle("");
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to update title.");
    }
  }

  function openTagEditor(item: KnowledgeItem) {
    setTagTarget(item);
    setTagDrafts(item.tags ? [...item.tags] : []);
    setNewTagInput("");
  }

  function handleAddDraftTag() {
    const cleaned = newTagInput.trim().toLowerCase().replace(/^#+/, "").slice(0, 40);
    if (!cleaned || tagDrafts.includes(cleaned) || tagDrafts.length >= 20) {
      setNewTagInput("");
      return;
    }
    setTagDrafts((prev) => [...prev, cleaned]);
    setNewTagInput("");
  }

  async function handleSaveTags(event: FormEvent) {
    event.preventDefault();
    if (!tagTarget || isSavingTags) return;
    try {
      setIsSavingTags(true);
      setError(null);
      const token = await getTokenOrThrow();
      const updated = await updateItemTags(token, tagTarget._id, tagDrafts);
      setItems((current) => current.map((e) => (e._id === tagTarget._id ? updated : e)));
      if (!selectedTag) {
        const nextSet = new Set(allTags);
        tagDrafts.forEach((t) => nextSet.add(t));
        setAllTags(Array.from(nextSet));
      }
      setTagTarget(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to update tags.");
    } finally {
      setIsSavingTags(false);
    }
  }

  async function handleAssignCollection(itemId: string, colId: string | null) {
    try {
      setError(null);
      const token = await getTokenOrThrow();
      const updated = await assignItemCollection(token, itemId, colId);
      setItems((current) => {
        if (selectedCollectionId && updated.collectionId !== selectedCollectionId) {
          return current.filter((e) => e._id !== itemId);
        }
        return current.map((e) => (e._id === itemId ? updated : e));
      });
      setMoveItemTarget(null);
      refreshCollectionsOnly();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to move item.");
    }
  }

  async function handleDeleteCollectionConfirmed() {
    if (!deleteCollectionTarget || isDeletingCollection) return;
    try {
      setIsDeletingCollection(true);
      setError(null);
      const token = await getTokenOrThrow();
      await deleteCollection(token, deleteCollectionTarget._id);
      const removedId = deleteCollectionTarget._id;
      setCollections((prev) => prev.filter((c) => c._id !== removedId));
      setDeleteCollectionTarget(null);
      if (selectedCollectionId === removedId) {
        setSelectedCollectionId(null);
      } else {
        setItems((prev) =>
          prev.map((item) =>
            item.collectionId === removedId ? { ...item, collectionId: undefined } : item
          )
        );
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to delete collection.");
    } finally {
      setIsDeletingCollection(false);
    }
  }

  async function handleGenerateFlashcards(itemId: string) {
    if (generatingAIKey) return;
    try {
      setGeneratingAIKey(`${itemId}:flashcards`);
      setError(null);
      const token = await getTokenOrThrow();
      const set = await generateFlashcards(token, itemId);
      setActiveFlashcardSet(set);
      if (showStudyLibrary) setSavedFlashcards((prev) => [set, ...prev]);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to generate flashcards.");
    } finally {
      setGeneratingAIKey(null);
    }
  }

  async function handleGenerateQuiz(itemId: string) {
    if (generatingAIKey) return;
    try {
      setGeneratingAIKey(`${itemId}:quiz`);
      setError(null);
      const token = await getTokenOrThrow();
      const quiz = await generateQuiz(token, itemId);
      setActiveQuiz(quiz);
      if (showStudyLibrary) setSavedQuizzes((prev) => [quiz, ...prev]);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to generate quiz.");
    } finally {
      setGeneratingAIKey(null);
    }
  }

  async function handleGenerateStudyNotes(itemId: string) {
    if (generatingAIKey) return;
    try {
      setGeneratingAIKey(`${itemId}:notes`);
      setError(null);
      const token = await getTokenOrThrow();
      const note = await generateStudyNotes(token, itemId);
      setActiveNote(note);
      if (showStudyLibrary) setSavedNotes((prev) => [note, ...prev]);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to generate study notes.");
    } finally {
      setGeneratingAIKey(null);
    }
  }

  async function handleDeleteConfirmed() {
    if (!deleteTarget || isDeleting) return;
    try {
      setIsDeleting(true);
      setError(null);
      const token = await getTokenOrThrow();
      await deleteItem(token, deleteTarget._id);
      setItems((current) => current.filter((item) => item._id !== deleteTarget._id));
      if (!selectedCollectionId && !selectedTag) {
        setUnfilteredTotalCount((c) => (c !== null ? Math.max(0, c - 1) : null));
      }
      setDeleteTarget(null);
      refreshCollectionsOnly();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to delete item.");
    } finally {
      setIsDeleting(false);
    }
  }

  const getItemIcon = (type: string) => {
    switch (type) {
      case "pdf":
        return <FileText className="h-5 w-5 text-violet-400" />;
      case "youtube":
        return <Video className="h-5 w-5 text-red-400" />;
      case "github":
        return <Code2 className="h-5 w-5 text-indigo-400" />;
      default:
        return <LinkIcon className="h-5 w-5 text-sky-400" />;
    }
  };

  const activeCollection = collections.find((c) => c._id === selectedCollectionId) || null;
  const isFiltered = Boolean(selectedCollectionId || selectedTag);

  return (
    <div className="space-y-6 animate-fade-in max-w-7xl mx-auto">
      {/* Top Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-2">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/20 text-violet-300 flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Knowledge Engine
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Knowledge <span className="gradient-text">Hub</span>
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-gray-400 max-w-xl leading-relaxed">
            Ingest PDFs, web pages, YouTube links, and GitHub repositories. Search with hybrid retrieval and generate study materials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMobileSidebar(!showMobileSidebar)}
            aria-expanded={showMobileSidebar}
            className="lg:hidden inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 text-xs font-semibold text-gray-200 transition hover:bg-white/10 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Filters
          </button>
          <button
            type="button"
            onClick={() => {
              pollAttemptsRef.current = 0;
              setPollLimitReached(false);
              loadData({ silent: true });
            }}
            disabled={isRefreshing || isLoading}
            aria-label="Refresh knowledge library"
            title="Refresh"
            className="inline-flex items-center justify-center rounded-xl bg-white/[0.06] border border-white/10 p-2 text-gray-300 transition hover:bg-white/10 hover:text-white cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showStudyLibrary;
              setShowStudyLibrary(next);
              if (next) loadStudyMaterials();
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
              showStudyLibrary
                ? "bg-violet-600/20 border-violet-500/40 text-violet-200"
                : "bg-white/[0.06] border-white/10 text-gray-200 hover:bg-white/10 hover:border-white/20"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 text-emerald-400" /> Study Library
          </button>
          <button
            type="button"
            onClick={() => setShowCreateCollectionModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 text-xs font-semibold text-gray-200 transition hover:bg-white/10 hover:border-white/20 cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5 text-violet-400" /> New Folder
          </button>
          <button
            type="button"
            onClick={() => setShowKnowledgeGraphModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 text-xs font-semibold text-gray-200 transition hover:bg-white/10 hover:border-white/20 cursor-pointer"
            title="View entity relationships and document graph"
          >
            <Network className="h-3.5 w-3.5 text-amber-400" /> Graph
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setDialogMode("link");
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 text-xs font-semibold text-gray-200 transition hover:bg-white/10 hover:border-white/20 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-sky-400" /> Save Link
          </button>
          <button
            type="button"
            onClick={() => {
              setUploadError(null);
              setError(null);
              setDialogMode("upload");
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-950/40 transition-all cursor-pointer border border-violet-400/20"
          >
            <Upload className="h-3.5 w-3.5" /> Upload PDF
          </button>
        </div>
      </div>

      {/* Collapsible Saved Study Materials Browser */}
      {showStudyLibrary && (
        <section className="glass-card rounded-2xl p-4 border border-white/[0.08] space-y-3" aria-label="Saved study materials">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-bold text-white">Saved Study Materials</h2>
            </div>
            <div className="flex items-center gap-1.5">
              {(["flashcards", "quizzes", "notes"] as StudyTab[]).map((tab) => {
                const count =
                  tab === "flashcards"
                    ? savedFlashcards.length
                    : tab === "quizzes"
                    ? savedQuizzes.length
                    : savedNotes.length;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStudyTab(tab)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                      studyTab === tab
                        ? "bg-violet-600/25 text-violet-200 border border-violet-500/40"
                        : "text-gray-400 hover:text-white bg-white/[0.03] border border-transparent"
                    }`}
                  >
                    {tab} ({count})
                  </button>
                );
              })}
              <button
                type="button"
                onClick={loadStudyMaterials}
                disabled={isLoadingStudy}
                aria-label="Refresh study materials"
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStudy ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowStudyLibrary(false)}
                aria-label="Close study library"
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {studyError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-200">
              <span>{studyError}</span>
              <button type="button" onClick={loadStudyMaterials} className="font-semibold underline hover:text-white cursor-pointer">
                Retry
              </button>
            </div>
          )}

          {isLoadingStudy ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-400">
              <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
              <span>Loading saved study materials...</span>
            </div>
          ) : studyTab === "flashcards" ? (
            savedFlashcards.length === 0 ? (
              <p className="text-xs text-gray-400 py-5 text-center">No flashcard sets yet. Click &ldquo;Cards&rdquo; on any ready document to generate one.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
                {savedFlashcards.map((set) => (
                  <button
                    key={set._id}
                    type="button"
                    onClick={() => setActiveFlashcardSet(set)}
                    className="p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-left transition cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-white truncate">{set.title}</p>
                    <p className="text-[11px] text-gray-400 mt-1">{set.cards.length} cards • {new Date(set.createdAt).toLocaleDateString()}</p>
                  </button>
                ))}
              </div>
            )
          ) : studyTab === "quizzes" ? (
            savedQuizzes.length === 0 ? (
              <p className="text-xs text-gray-400 py-5 text-center">No quizzes yet. Click &ldquo;Quiz&rdquo; on any ready document to generate one.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
                {savedQuizzes.map((quiz) => (
                  <button
                    key={quiz._id}
                    type="button"
                    onClick={() => setActiveQuiz(quiz)}
                    className="p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-left transition cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-white truncate">{quiz.title}</p>
                    <p className="text-[11px] text-gray-400 mt-1">
                      {quiz.questions.length} questions • {quiz.attempts?.length || 0} attempt{quiz.attempts?.length === 1 ? "" : "s"}
                    </p>
                  </button>
                ))}
              </div>
            )
          ) : savedNotes.length === 0 ? (
            <p className="text-xs text-gray-400 py-5 text-center">No study notes yet. Click &ldquo;Notes&rdquo; on any ready document to generate one.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
              {savedNotes.map((note) => (
                <button
                  key={note._id}
                  type="button"
                  onClick={() => setActiveNote(note)}
                  className="p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-left transition cursor-pointer"
                >
                  <p className="text-xs font-semibold text-white truncate">{note.title}</p>
                  <p className="text-[11px] text-gray-400 mt-1">{new Date(note.createdAt).toLocaleDateString()}</p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Hybrid Search Workspace */}
      <div className="glass-card rounded-2xl p-3 sm:p-4 border border-white/[0.08]">
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
            <input
              type="text"
              aria-label="Search knowledge base"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value) setSearchResults(null);
              }}
              placeholder="Search documents, notes, vectors..."
              className="w-full glass-input rounded-xl pl-10 pr-4 py-2 text-xs sm:text-sm text-white placeholder-gray-500 transition-all"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex items-center justify-between p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs" role="group" aria-label="Search mode">
              {(["hybrid", "vector", "keyword"] as SearchMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={searchMode === mode}
                  onClick={() => setSearchMode(mode)}
                  className={`flex-1 sm:flex-none px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold capitalize transition-all cursor-pointer text-center ${
                    searchMode === mode
                      ? "bg-violet-600/30 text-violet-200 border border-violet-500/40 shadow-sm"
                      : "text-gray-400 hover:text-white border border-transparent"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white font-medium text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 flex-shrink-0"
            >
              {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Search"}
            </button>
          </div>
        </form>

        {/* Search Results Display */}
        {searchResults && (
          <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-gray-300 flex items-center gap-1.5">
                <span>Retrieved <strong className="text-violet-300">{searchResults.length}</strong> chunk{searchResults.length === 1 ? "" : "s"}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-600/20 text-violet-300 uppercase">
                  {searchMode}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchResults(null);
                }}
                className="text-xs text-gray-400 hover:text-white cursor-pointer"
              >
                Clear Results
              </button>
            </div>

            {searchResults.length === 0 ? (
              <p className="text-xs text-gray-400 py-3">
                No matching chunks found for &ldquo;{searchQuery}&rdquo;. Try another keyword or switch search mode.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto pr-1">
                {searchResults.map((res, idx) => (
                  <div key={`${res.itemId}-${idx}`} className="p-2.5 sm:p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs text-gray-300 flex flex-col gap-1 hover:border-violet-500/30 transition-colors">
                    <div className="flex items-center justify-between font-medium text-white gap-2">
                      <span className="text-gray-200 truncate">{res.itemTitle || `Result #${idx + 1}`}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-600/20 border border-violet-500/30 text-violet-300 font-mono flex-shrink-0">
                        {typeof res.score === "number" ? res.score.toFixed(3) : res.score}{res.matchType ? ` • ${res.matchType}` : ""}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-gray-400 font-sans break-words">&ldquo;{res.text}&rdquo;</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Knowledge Workspace Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Left Sidebar: Collections & Tags */}
        <aside className={`lg:col-span-1 space-y-5 ${showMobileSidebar ? "block" : "hidden lg:block"}`}>
          {/* Folders / Collections Card */}
          <div className="glass-card p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
              <h2 className="font-bold text-xs uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <Folder className="w-3.5 h-3.5 text-violet-400" /> Collections
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateCollectionModal(true)}
                aria-label="Create collection"
                className="p-1 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 cursor-pointer"
                title="Create Collection"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <nav className="flex flex-col gap-1" aria-label="Collections filter">
              <button
                type="button"
                onClick={() => {
                  setSelectedCollectionId(null);
                  setShowMobileSidebar(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  selectedCollectionId === null
                    ? "bg-violet-600/20 border border-violet-500/30 text-violet-200 shadow-sm"
                    : "text-gray-400 hover:bg-white/5 hover:text-white border border-transparent"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-violet-400" /> All Documents
                </span>
                {unfilteredTotalCount !== null && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/5 text-[10px] font-mono text-gray-400">{unfilteredTotalCount}</span>
                )}
              </button>

              {collections.map((col) => (
                <div
                  key={col._id}
                  className={`group flex items-center gap-1 rounded-xl border transition-all ${
                    selectedCollectionId === col._id
                      ? "bg-violet-600/20 border-violet-500/30 text-violet-200 shadow-sm"
                      : "border-transparent text-gray-400 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCollectionId(col._id);
                      setShowMobileSidebar(false);
                    }}
                    className="flex-1 min-w-0 flex items-center justify-between px-3 py-2 text-xs font-medium cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: col.color || "#8B5CF6" }} />
                      <span className="truncate">{col.name}</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md bg-white/5 text-[10px] font-mono text-gray-400 flex-shrink-0">{col.itemCount ?? 0}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteCollectionTarget(col)}
                    aria-label={`Delete collection ${col.name}`}
                    title={`Delete ${col.name}`}
                    className="mr-1.5 p-1 rounded-lg text-gray-500 hover:text-rose-300 hover:bg-rose-500/15 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition cursor-pointer flex-shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </nav>
          </div>

          {/* Tags Filtering */}
          {allTags.length > 0 && (
            <div className="glass-card p-4 rounded-2xl space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
                <h2 className="font-bold text-xs uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                  <TagIcon className="w-3.5 h-3.5 text-violet-400" /> Tags
                </h2>
                {selectedTag && (
                  <button type="button" onClick={() => setSelectedTag(null)} className="text-[10px] text-violet-300 hover:text-white cursor-pointer">
                    Clear Filter
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={selectedTag === tag}
                    onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                      selectedTag === tag
                        ? "bg-violet-600 text-white shadow-md shadow-violet-900/40 border border-violet-400/30"
                        : "bg-white/[0.04] border border-white/[0.08] text-gray-300 hover:border-white/20 hover:text-white"
                    }`}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Right Content Area: Document Grid */}
        <main className="lg:col-span-3 space-y-4">
          {pollLimitReached && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200">
              <span>Some items are still processing. Auto-refresh paused to avoid excessive requests.</span>
              <button
                type="button"
                onClick={() => {
                  pollAttemptsRef.current = 0;
                  setPollLimitReached(false);
                  loadData({ silent: true });
                }}
                className="font-semibold underline hover:text-white cursor-pointer flex-shrink-0"
              >
                Check Status
              </button>
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-400" />
              <p className="flex-1 break-words">{error}</p>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="text-rose-200 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {isLoading ? (
            <div role="status" className="glass-card flex min-h-[40vh] flex-col items-center justify-center gap-3 rounded-2xl p-8 text-gray-400">
              <Loader2 className="h-8 w-8 animate-spin text-violet-400" />
              <p className="text-xs font-medium">Loading knowledge assets...</p>
            </div>
          ) : items.length === 0 ? (
            <div className="glass-card flex min-h-[42vh] flex-col items-center justify-center rounded-2xl p-8 text-center">
              <div className="mb-4 rounded-2xl border border-violet-500/20 bg-violet-500/10 p-4">
                <FileText className="h-8 w-8 text-violet-300" />
              </div>
              <h2 className="text-lg font-bold text-white">
                {isFiltered ? "No items match this filter" : "No knowledge items yet"}
              </h2>
              <p className="mt-2 max-w-sm text-xs leading-relaxed text-gray-400">
                {isFiltered
                  ? `Nothing found in ${activeCollection ? `"${activeCollection.name}"` : "your library"}${selectedTag ? ` with tag #${selectedTag}` : ""}.`
                  : "Upload a PDF document or save a website, YouTube, or GitHub link to extract content, generate embeddings, and build your knowledge base."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                {isFiltered && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCollectionId(null);
                      setSelectedTag(null);
                    }}
                    className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer"
                  >
                    Clear Filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUploadError(null);
                    setDialogMode("upload");
                  }}
                  className="px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-violet-900/30 transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" /> Upload PDF
                </button>
                <button
                  type="button"
                  onClick={() => setDialogMode("link")}
                  className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Save Link
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {items.map((item) => {
                const safeUrl = getSafeExternalUrl(item.originalUrl);
                const isItemGenerating = generatingAIKey?.startsWith(`${item._id}:`) ?? false;

                return (
                  <article
                    key={item._id}
                    className="glass-card glass-card-hover rounded-2xl p-3.5 sm:p-5 space-y-3.5 relative overflow-hidden"
                  >
                    <div className="flex items-start gap-3">
                      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 sm:p-3 flex-shrink-0 shadow-inner">
                        {getItemIcon(item.type)}
                      </div>

                      <div className="min-w-0 flex-1">
                        {editingId === item._id ? (
                          <div className="flex gap-1.5 sm:gap-2">
                            <input
                              value={editingTitle}
                              aria-label="Edit item title"
                              maxLength={200}
                              onChange={(event) => setEditingTitle(event.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleSaveTitle(item);
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              className="min-w-0 flex-1 rounded-lg border border-violet-500/40 bg-black/40 px-2.5 py-1 text-xs sm:text-sm text-white outline-none focus:ring-2 focus:ring-violet-500/30"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveTitle(item)}
                              aria-label="Save title"
                              className="rounded-lg bg-emerald-500/20 p-1.5 sm:p-2 text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              aria-label="Cancel title edit"
                              className="rounded-lg bg-white/10 p-1.5 sm:p-2 text-gray-300 hover:bg-white/15 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <h2 className="truncate text-xs sm:text-base font-bold text-white tracking-tight">{item.title}</h2>
                          </div>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px] text-gray-400">
                          <span className="rounded-md bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 uppercase font-medium text-gray-300">{item.type}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-semibold uppercase flex items-center gap-1 ${
                              item.status === "ready"
                                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/20"
                                : item.status === "failed"
                                  ? "bg-rose-500/15 text-rose-400 border border-rose-500/20"
                                  : item.status === "processing"
                                    ? "bg-sky-500/15 text-sky-400 border border-sky-500/20"
                                    : "bg-amber-500/15 text-amber-400 border border-amber-500/20"
                            }`}
                          >
                            {(item.status === "processing" || item.status === "pending") && (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            )}
                            {item.status}
                          </span>

                          <span>{new Date(item.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
                          {item.fileSize ? <span>• {(item.fileSize / 1024 / 1024).toFixed(1)} MB</span> : null}
                        </div>

                        {/* Error & Retry Banner for Failed Items */}
                        {item.status === "failed" && (
                          <div className="mt-2.5 p-2.5 sm:p-3 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <span className="font-semibold text-rose-300 block">Processing Failed</span>
                                <p className="text-[11px] text-rose-200/80 break-words">{item.errorMessage || "The document content could not be processed."}</p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRetry(item._id)}
                              disabled={retryingItemId === item._id}
                              className="px-3 py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/40 text-rose-200 text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 flex-shrink-0"
                            >
                              <RotateCcw className={`w-3 h-3 ${retryingItemId === item._id ? "animate-spin" : ""}`} />
                              {retryingItemId === item._id ? "Retrying..." : "Retry"}
                            </button>
                          </div>
                        )}

                        {/* AI Summary */}
                        {item.summary && (
                          <div className="mt-2.5 p-2.5 sm:p-3 rounded-xl bg-violet-950/20 border border-violet-500/20 text-xs text-violet-200/90 leading-relaxed break-words">
                            <span className="font-semibold text-violet-300 mb-1 flex items-center gap-1">
                              <Sparkles className="w-3.5 h-3.5 text-violet-400" /> AI Summary
                            </span>
                            {item.summary}
                          </div>
                        )}

                        {/* Tag Pills */}
                        {item.tags && item.tags.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {item.tags.map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setSelectedTag(selectedTag === t ? null : t)}
                                className="px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-violet-500/15 border border-white/[0.08] text-[10px] text-gray-300 font-medium cursor-pointer transition"
                              >
                                #{t}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Feature Action Buttons */}
                    <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0">
                        {item.type === "pdf" ? (
                          <Link
                            to={`/viewer/${item._id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-xs font-semibold text-violet-300 transition"
                          >
                            <ExternalLink className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> PDF
                          </Link>
                        ) : safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs font-semibold text-sky-300 transition"
                          >
                            <ExternalLink className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> Open
                          </a>
                        ) : null}

                        <Link
                          to={`/assistant?itemId=${item._id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-200 hover:text-white transition"
                        >
                          <Bot className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-violet-400" /> Chat
                        </Link>

                        {item.status === "ready" && (
                          <>
                            <button
                              type="button"
                              disabled={isItemGenerating || Boolean(generatingAIKey)}
                              onClick={() => handleGenerateFlashcards(item._id)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-xs font-semibold text-amber-300 transition cursor-pointer disabled:opacity-50"
                            >
                              {generatingAIKey === `${item._id}:flashcards` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="h-3 w-3 sm:h-3.5 sm:w-3.5" />} Cards
                            </button>

                            <button
                              type="button"
                              disabled={isItemGenerating || Boolean(generatingAIKey)}
                              onClick={() => handleGenerateQuiz(item._id)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/25 text-xs font-semibold text-indigo-300 transition cursor-pointer disabled:opacity-50"
                            >
                              {generatingAIKey === `${item._id}:quiz` ? <Loader2 className="w-3 h-3 animate-spin" /> : <HelpCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5" />} Quiz
                            </button>

                            <button
                              type="button"
                              disabled={isItemGenerating || Boolean(generatingAIKey)}
                              onClick={() => handleGenerateStudyNotes(item._id)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-xs font-semibold text-emerald-300 transition cursor-pointer disabled:opacity-50"
                            >
                              {generatingAIKey === `${item._id}:notes` ? <Loader2 className="w-3 h-3 animate-spin" /> : <BookOpen className="h-3 w-3 sm:h-3.5 sm:w-3.5" />} Notes
                            </button>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => openTagEditor(item)}
                          aria-label={`Edit tags for ${item.title}`}
                          className="rounded-lg p-1.5 text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="Manage Tags"
                        >
                          <TagIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMoveItemTarget(item)}
                          aria-label={`Move ${item.title} to folder`}
                          className="rounded-lg p-1.5 text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="Move to Folder"
                        >
                          <FolderInput className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(item._id);
                            setEditingTitle(item.title);
                          }}
                          aria-label={`Edit title for ${item.title}`}
                          className="rounded-lg p-1.5 text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="Edit Title"
                        >
                          <Edit3 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`Delete ${item.title}`}
                          className="rounded-lg p-1.5 text-gray-400 hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                          title="Delete Document"
                        >
                          <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      {activeFlashcardSet && (
        <FlashcardsModal set={activeFlashcardSet} onClose={() => setActiveFlashcardSet(null)} />
      )}

      {activeQuiz && (
        <QuizModal quiz={activeQuiz} onClose={() => setActiveQuiz(null)} />
      )}

      {activeNote && (
        <StudyNoteModal note={activeNote} onClose={() => setActiveNote(null)} />
      )}

      {showCreateCollectionModal && (
        <CollectionModal
          onCreated={(col) => setCollections((prev) => [col, ...prev])}
          onClose={() => setShowCreateCollectionModal(false)}
        />
      )}

      {/* Manage Tags Modal */}
      {tagTarget && (
        <Dialog title="Manage Tags" onClose={() => setTagTarget(null)}>
          <form onSubmit={handleSaveTags} className="space-y-4">
            <p className="text-xs text-gray-300">
              Update tags for <span className="font-semibold text-white">{tagTarget.title}</span>.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="New tag name"
                value={newTagInput}
                maxLength={40}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddDraftTag();
                  }
                }}
                placeholder="Add a tag (e.g. systems, exam)"
                className="flex-1 glass-input rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={handleAddDraftTag}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
              >
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 min-h-[2rem]">
              {tagDrafts.length === 0 ? (
                <span className="text-[11px] text-gray-500">No tags assigned.</span>
              ) : (
                tagDrafts.map((tag) => (
                  <span key={tag} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600/20 border border-violet-500/30 text-xs text-violet-200">
                    #{tag}
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      onClick={() => setTagDrafts((prev) => prev.filter((t) => t !== tag))}
                      className="hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))
              )}
            </div>
            <SubmitButton isSubmitting={isSavingTags} label="Save Tags" />
          </form>
        </Dialog>
      )}

      {/* Move Item to Folder Modal */}
      {moveItemTarget && (
        <Dialog title="Move to Folder" onClose={() => setMoveItemTarget(null)}>
          <p className="text-xs text-gray-300 mb-4">
            Select a collection folder for <span className="font-semibold text-white">{moveItemTarget.title}</span>:
          </p>
          <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
            <button
              type="button"
              onClick={() => handleAssignCollection(moveItemTarget._id, null)}
              className="p-3 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 text-left text-xs font-medium text-white flex items-center justify-between cursor-pointer"
            >
              <span>No Folder (Unassigned)</span>
              {!moveItemTarget.collectionId && <Check className="w-4 h-4 text-emerald-400" />}
            </button>
            {collections.map((col) => (
              <button
                key={col._id}
                type="button"
                onClick={() => handleAssignCollection(moveItemTarget._id, col._id)}
                className="p-3 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 text-left text-xs font-medium text-white flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: col.color || "#8B5CF6" }} />
                  {col.name}
                </span>
                {moveItemTarget.collectionId === col._id && <Check className="w-4 h-4 text-emerald-400" />}
              </button>
            ))}
          </div>
        </Dialog>
      )}

      {/* Save Link Modal */}
      {dialogMode === "link" && (
        <Dialog title="Save Web Link" onClose={() => setDialogMode(null)}>
          <form onSubmit={handleAddLink} className="space-y-4">
            <div>
              <label htmlFor="link-url-input" className="block text-xs font-semibold text-gray-300 mb-1.5">URL (Website, YouTube, or GitHub)</label>
              <input
                id="link-url-input"
                required
                type="url"
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                placeholder="https://example.com/article"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="link-title-input" className="block text-xs font-semibold text-gray-300 mb-1.5">Title (Optional)</label>
              <input
                id="link-title-input"
                maxLength={200}
                value={linkTitle}
                onChange={(event) => setLinkTitle(event.target.value)}
                placeholder="Auto-extracted if left blank"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white"
              />
            </div>
            <SubmitButton isSubmitting={isSubmitting} label="Save & Ingest Link" />
          </form>
        </Dialog>
      )}

      {/* Upload PDF Modal */}
      {dialogMode === "upload" && (
        <Dialog title="Upload PDF Document" onClose={() => setDialogMode(null)}>
          <form onSubmit={handleUpload} className="space-y-4">
            <div>
              <span className="block text-xs font-semibold text-gray-300 mb-1.5">PDF File</span>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingPdf(true);
                }}
                onDragLeave={() => setIsDraggingPdf(false)}
                onDrop={handlePdfDrop}
                className={`border-2 border-dashed rounded-2xl p-6 text-center transition-colors ${
                  isDraggingPdf
                    ? "border-violet-400 bg-violet-500/10"
                    : "border-white/15 hover:border-violet-500/40 bg-white/[0.02]"
                }`}
              >
                <Upload className="w-8 h-8 text-violet-400 mx-auto mb-2" />
                <p className="text-xs text-gray-200 font-medium mb-1 break-all">
                  {uploadFileValue ? uploadFileValue.name : "Drag & drop a PDF here, or browse from your device"}
                </p>
                <p className="text-[10px] text-gray-400">
                  {uploadFileValue
                    ? `${(uploadFileValue.size / 1024 / 1024).toFixed(2)} MB • PDF`
                    : "PDF files only • Up to 50 MB"}
                </p>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(event) => applySelectedPdf(event.target.files?.[0] ?? null)}
                  className="sr-only"
                  id="pdf-upload-input"
                />
                <div className="mt-3 flex items-center justify-center gap-2">
                  <label
                    htmlFor="pdf-upload-input"
                    className="inline-block px-3.5 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 text-violet-200 text-xs font-semibold cursor-pointer transition"
                  >
                    {uploadFileValue ? "Choose Different File" : "Browse Files"}
                  </label>
                  {uploadFileValue && (
                    <button
                      type="button"
                      onClick={() => applySelectedPdf(null)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-gray-200 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              {uploadError && (
                <p role="alert" className="mt-2 text-xs text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{uploadError}</span>
                </p>
              )}
            </div>

            <div>
              <label htmlFor="pdf-title-input" className="block text-xs font-semibold text-gray-300 mb-1.5">Document Title (Optional)</label>
              <input
                id="pdf-title-input"
                maxLength={200}
                value={uploadTitle}
                onChange={(event) => setUploadTitle(event.target.value)}
                placeholder="Leave blank to use filename"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white"
              />
            </div>

            <SubmitButton isSubmitting={isSubmitting} disabled={!uploadFileValue} label="Upload & Process PDF" />
          </form>
        </Dialog>
      )}

      {/* Delete Item Confirmation Modal */}
      {deleteTarget && (
        <Dialog title="Delete Document" onClose={() => setDeleteTarget(null)}>
          <p className="text-xs sm:text-sm leading-relaxed text-gray-300">
            Are you sure you want to delete <span className="font-semibold text-white">&ldquo;{deleteTarget.title}&rdquo;</span>? All indexed chunks, embeddings, and linked data will be permanently removed.
          </p>
          <div className="mt-5 flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
              className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={handleDeleteConfirmed}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-950/40 cursor-pointer disabled:opacity-50"
            >
              {isDeleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Delete Permanently
            </button>
          </div>
        </Dialog>
      )}

      {/* Delete Collection Confirmation Modal */}
      {deleteCollectionTarget && (
        <Dialog title="Delete Collection" onClose={() => setDeleteCollectionTarget(null)}>
          <p className="text-xs sm:text-sm leading-relaxed text-gray-300">
            Delete folder <span className="font-semibold text-white">&ldquo;{deleteCollectionTarget.name}&rdquo;</span>? Documents inside this folder will remain in your library as unassigned.
          </p>
          <div className="mt-5 flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isDeletingCollection}
              onClick={() => setDeleteCollectionTarget(null)}
              className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeletingCollection}
              onClick={handleDeleteCollectionConfirmed}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              {isDeletingCollection && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Delete Folder
            </button>
          </div>
        </Dialog>
      )}

      {/* Knowledge Graph Modal */}
      {showKnowledgeGraphModal && (
        <KnowledgeGraphModal onClose={() => setShowKnowledgeGraphModal(false)} />
      )}
    </div>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <ModalFrame onClose={onClose} ariaLabel={title} maxWidthClass="max-w-lg">
      <div className="glass-card w-full rounded-2xl p-4 sm:p-6 shadow-2xl border border-white/10 max-h-[90vh] overflow-y-auto">
        <div className="mb-4 flex items-center justify-between pb-3 border-b border-white/[0.06]">
          <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </ModalFrame>
  );
}

function SubmitButton({ isSubmitting, disabled, label }: { isSubmitting: boolean; disabled?: boolean; label: string }) {
  return (
    <button
      type="submit"
      disabled={isSubmitting || disabled}
      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-500 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-lg shadow-violet-900/30 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
      {label}
    </button>
  );
}
