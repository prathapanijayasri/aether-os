import { useState } from "react";
import { X, Copy, Check, Download, BookOpen } from "lucide-react";
import type { Note } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";
import MarkdownRenderer from "./MarkdownRenderer";

interface Props {
  note: Note;
  onClose: () => void;
}

export default function StudyNoteModal({ note, onClose }: Props) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownload = () => {
    const blob = new Blob([note.content], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${note.title.replace(/[^a-zA-Z0-9]/g, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ModalFrame onClose={onClose} ariaLabel={`Study Notes: ${note.title}`} maxWidthClass="max-w-4xl">
      <div className="bg-[#12141a] border border-white/10 rounded-2xl w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-4 sm:gap-6 relative max-h-[90vh]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/5 pb-3 sm:pb-4 gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-600/10 border border-emerald-500/20 text-emerald-400 flex-shrink-0">
              <BookOpen className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-lg text-white truncate">{note.title}</h2>
              <p className="text-xs text-gray-400">AI-Generated Study Notes (Markdown)</p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy study notes as Markdown"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-gray-300 hover:text-white transition-colors cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              aria-label="Download study notes as Markdown file"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-gray-300 hover:text-white transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> .md
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close study notes"
              className="p-1.5 sm:p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto pr-2 text-gray-200 text-sm leading-relaxed">
          {note.content?.trim() ? (
            <div className="prose prose-invert max-w-none prose-headings:text-white prose-a:text-violet-400 prose-code:text-violet-300 prose-pre:bg-black/50 prose-pre:border prose-pre:border-white/10">
              <MarkdownRenderer content={note.content} />
            </div>
          ) : (
            <p className="text-center text-gray-400 py-8 text-sm">This study note is empty.</p>
          )}
        </div>
      </div>
    </ModalFrame>
  );
}
