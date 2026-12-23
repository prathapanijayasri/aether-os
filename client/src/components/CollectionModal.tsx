import { useState } from "react";
import { useAuth } from "@clerk/react";
import { X, FolderPlus, Palette } from "lucide-react";
import type { Collection } from "../lib/itemsApi";
import { createCollection } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";

interface Props {
  onCreated: (col: Collection) => void;
  onClose: () => void;
}

const PRESET_COLORS = ["#8B5CF6", "#3B82F6", "#10B981", "#F59E0B", "#EF4444", "#EC4899", "#6366F1"];

export default function CollectionModal({ onCreated, onClose }: Props) {
  const { getToken } = useAuth();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    try {
      setLoading(true);
      setError("");
      const freshToken = await getToken();
      if (!freshToken) throw new Error("Session expired. Please sign in again.");
      const col = await createCollection(freshToken, { name, description, color });
      onCreated(col);
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to create collection");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalFrame onClose={onClose} ariaLabel="Create Collection" maxWidthClass="max-w-md">
      <div className="bg-[#12141a] border border-white/10 rounded-2xl w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-4 sm:gap-6 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-violet-600/10 border border-violet-500/20 text-violet-400 flex-shrink-0">
              <FolderPlus className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-lg text-white truncate">Create Collection</h2>
              <p className="text-xs text-gray-400">Organize your documents into folders</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create collection dialog"
            className="p-1.5 sm:p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {error && (
            <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 p-2.5 rounded-lg">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="collection-name" className="text-xs font-semibold text-gray-300 block mb-1">
              Folder Name *
            </label>
            <input
              id="collection-name"
              type="text"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. AI Research, Backend, Physics..."
              className="w-full glass-input rounded-xl px-4 py-2.5 text-sm text-white placeholder-gray-500"
            />
          </div>

          <div>
            <label htmlFor="collection-desc" className="text-xs font-semibold text-gray-300 block mb-1">
              Description (Optional)
            </label>
            <textarea
              id="collection-desc"
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary of what this collection contains..."
              rows={3}
              className="w-full glass-input rounded-xl px-4 py-2.5 text-sm text-white placeholder-gray-500 resize-none"
            />
          </div>

          <div>
            <span className="text-xs font-semibold text-gray-300 block mb-2 flex items-center gap-1">
              <Palette className="w-3.5 h-3.5" /> Color Theme
            </span>
            <div className="flex items-center gap-2">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Select color ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                    color === c ? "ring-2 ring-white scale-110" : "opacity-70 hover:opacity-100"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-4 pt-4 border-t border-white/5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-sm font-medium text-gray-300 hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !name.trim()}
              className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-medium text-sm shadow-md shadow-violet-900/30 transition-colors cursor-pointer"
            >
              {loading ? "Creating..." : "Create Collection"}
            </button>
          </div>
        </form>
      </div>
    </ModalFrame>
  );
}
