import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@clerk/react";
import {
  X,
  Brain,
  Plus,
  Trash2,
  Edit3,
  Check,
  Search,
  Loader2,
  AlertCircle,
  Tag,
  ShieldCheck,
} from "lucide-react";
import type { MemoryItem, MemoryType } from "../lib/itemsApi";
import { listMemories, addMemory, updateMemory, deleteMemory } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";

interface Props {
  onClose: () => void;
}

const MEMORY_TYPES: { label: string; value: MemoryType | "all" }[] = [
  { label: "All Types", value: "all" },
  { label: "Preferences", value: "preference" },
  { label: "Goals", value: "goal" },
  { label: "Project Context", value: "project_context" },
  { label: "Learning Context", value: "learning_context" },
  { label: "Personal Context", value: "personal_context" },
  { label: "Instructions", value: "instruction" },
];

export default function MemoryManagerModal({ onClose }: Props) {
  const { getToken } = useAuth();
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<MemoryType | "all">("all");

  const [showAddForm, setShowAddForm] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newType, setNewType] = useState<MemoryType>("preference");
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const token = await getToken();
      if (!token) throw new Error("Session expired. Please sign in again.");
      const data = await listMemories(token);
      setMemories(data || []);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to load memories");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    loadMemories();
  }, [loadMemories]);

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newContent.trim()) return;

    try {
      setSaving(true);
      setError("");
      const token = await getToken();
      if (!token) throw new Error("Session expired. Please sign in again.");
      const created = await addMemory(token, {
        content: newContent.trim(),
        type: newType,
        source: "explicit_user",
        confidence: 1.0,
      });
      setMemories((prev) => [created, ...prev]);
      setNewContent("");
      setShowAddForm(false);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to save memory");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(id: string) {
    if (!editContent.trim()) return;
    try {
      setError("");
      const token = await getToken();
      if (!token) throw new Error("Session expired. Please sign in again.");
      const updated = await updateMemory(token, id, { content: editContent.trim() });
      setMemories((prev) => prev.map((m) => (m._id === id ? updated : m)));
      setEditingId(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to update memory");
    }
  }

  async function handleDeleteMemory(id: string) {
    try {
      setError("");
      const token = await getToken();
      if (!token) throw new Error("Session expired. Please sign in again.");
      await deleteMemory(token, id);
      setMemories((prev) => prev.filter((m) => m._id !== id));
      setConfirmDeleteId(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to delete memory");
    }
  }

  const filteredMemories = memories.filter((m) => {
    const matchesSearch =
      m.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.type.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesType =
      selectedType === "all" || m.type.toLowerCase() === selectedType.toLowerCase();
    return matchesSearch && matchesType;
  });

  return (
    <ModalFrame onClose={onClose} ariaLabel="Long-Term Memory Manager" maxWidthClass="max-w-2xl">
      <div className="bg-[#0f1117] border border-white/10 rounded-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-white/10 bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 flex-shrink-0">
              <Brain className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-base sm:text-lg text-white flex items-center gap-2">
                Long-Term Memory
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-300 border border-violet-500/30">
                  {memories.length}
                </span>
              </h2>
              <p className="text-xs text-gray-400 truncate">
                User-owned persistent context and preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close memory manager"
            className="p-2 text-gray-400 hover:text-white rounded-xl hover:bg-white/5 transition cursor-pointer flex-shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-white/10 bg-black/20 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-3" />
            <input
              aria-label="Search memories"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search memories by keyword..."
              className="w-full glass-input rounded-xl text-xs pl-8 pr-3 py-2.5 placeholder-gray-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter memories by type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value as any)}
              className="glass-input rounded-xl px-3 py-2 text-xs text-gray-200 cursor-pointer"
            >
              {MEMORY_TYPES.map((t) => (
                <option key={t.value} value={t.value} className="bg-[#12141a] text-gray-200">
                  {t.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mx-4 mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {showAddForm && (
          <form
            onSubmit={handleAddMemory}
            className="p-4 bg-violet-950/20 border-b border-violet-500/20 flex flex-col gap-3 animate-fade-in"
          >
            <div className="flex items-center justify-between">
              <label htmlFor="new-memory-content" className="text-xs font-semibold text-violet-300 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" /> Add Explicit Memory
              </label>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-xs text-gray-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <textarea
              id="new-memory-content"
              required
              rows={2}
              maxLength={1000}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="e.g. 'I prefer TypeScript examples', 'My main project is AetherOS'..."
              className="w-full glass-input rounded-xl p-3 text-xs text-white placeholder-gray-500"
            />

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="new-memory-type" className="text-[11px] text-gray-400">
                  Type:
                </label>
                <select
                  id="new-memory-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as MemoryType)}
                  className="glass-input rounded-lg px-2.5 py-1 text-xs text-gray-200"
                >
                  <option value="preference" className="bg-[#12141a]">Preference</option>
                  <option value="goal" className="bg-[#12141a]">Goal</option>
                  <option value="project_context" className="bg-[#12141a]">Project Context</option>
                  <option value="learning_context" className="bg-[#12141a]">Learning Context</option>
                  <option value="personal_context" className="bg-[#12141a]">Personal Context</option>
                  <option value="instruction" className="bg-[#12141a]">Instruction</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={saving || !newContent.trim()}
                className="px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-semibold text-xs transition cursor-pointer flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Save Memory</span>
              </button>
            </div>
          </form>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 text-gray-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
              <span className="text-xs">Loading personal memories...</span>
            </div>
          ) : filteredMemories.length === 0 ? (
            <div className="text-center py-16 text-gray-400 text-xs">
              <Brain className="w-8 h-8 text-gray-600 mx-auto mb-2 opacity-60" />
              {searchQuery
                ? "No memories matched your search."
                : "No long-term memories saved yet."}
            </div>
          ) : (
            filteredMemories.map((mem) => {
              const isEditing = editingId === mem._id;
              const isConfirmingDelete = confirmDeleteId === mem._id;

              return (
                <div
                  key={mem._id}
                  className="p-3.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/5 transition flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-violet-500/10 text-violet-300 border border-violet-500/20">
                        {mem.type.replace(/_/g, " ")}
                      </span>
                      <span className="text-[10px] text-gray-400 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-emerald-400" />
                        {mem.source === "inferred" ? "Inferred" : "Explicit"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(mem._id)}
                            className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/15 text-gray-300 text-[10px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          {isEditing ? (
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(mem._id)}
                              aria-label="Save memory edit"
                              className="p-1 text-emerald-400 hover:text-emerald-300 rounded cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(mem._id);
                                setEditContent(mem.content);
                              }}
                              aria-label="Edit memory"
                              className="p-1 text-gray-400 hover:text-white rounded cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(mem._id)}
                            aria-label="Delete memory"
                            className="p-1 text-gray-400 hover:text-rose-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isEditing ? (
                    <input
                      type="text"
                      aria-label="Edit memory content"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs text-white"
                      autoFocus
                    />
                  ) : (
                    <p className="text-xs text-gray-200 leading-relaxed">{mem.content}</p>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="p-3 border-t border-white/10 bg-white/[0.02] flex items-center justify-between text-[11px] text-gray-400">
          <span>Memories are strictly isolated to your account.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white font-medium cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}
