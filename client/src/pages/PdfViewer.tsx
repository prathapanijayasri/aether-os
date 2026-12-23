import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { useAuth } from "@clerk/react";
import {
  ArrowLeft,
  Bot,
  FileText,
  Loader2,
  AlertTriangle,
  Download,
} from "lucide-react";
import type { KnowledgeItem } from "../lib/itemsApi";
import { fetchItemFileBlob, getItem } from "../lib/itemsApi";

export default function PdfViewer() {
  const { itemId } = useParams<{ itemId: string }>();
  const { getToken } = useAuth();
  const navigate = useNavigate();

  const [item, setItem] = useState<KnowledgeItem | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let createdUrl: string | null = null;

    async function loadPdf() {
      if (!itemId) return;
      try {
        setIsLoading(true);
        setError(null);
        const token = await getToken();
        if (!token) throw new Error("Could not retrieve authentication token.");

        const fetchedItem = await getItem(token, itemId);
        if (isMounted) setItem(fetchedItem);

        if (fetchedItem.type !== "pdf") {
          throw new Error("This item is not a PDF document and cannot be opened in the PDF viewer.");
        }

        const blob = await fetchItemFileBlob(token, itemId);
        createdUrl = URL.createObjectURL(blob);
        if (isMounted) setPdfUrl(createdUrl);
      } catch (err: any) {
        if (isMounted) {
          setError(
            err?.response?.data?.error || err.message || "Failed to load PDF document."
          );
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadPdf();

    return () => {
      isMounted = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [itemId, getToken]);

  return (
    <div className="flex flex-col h-[calc(100dvh-9.5rem)] md:h-[calc(100vh-6rem)] animate-fade-in space-y-2.5 sm:space-y-3 max-w-7xl mx-auto">
      {/* Top Header Bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between glass-card p-3 sm:p-4 rounded-2xl border border-white/[0.08]">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="p-1.5 sm:p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white transition cursor-pointer border border-white/[0.06] flex-shrink-0"
            title="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="p-2 sm:p-2.5 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 flex-shrink-0">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xs sm:text-base font-bold text-white truncate tracking-tight">
              {item ? item.title : "Document Viewer"}
            </h1>
            {item && (
              <p className="text-[10px] sm:text-[11px] text-gray-400 truncate">
                {item.fileName || "document.pdf"} • PDF Asset
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-shrink-0">
          {itemId && (
            <Link
              to={`/assistant?itemId=${itemId}`}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 rounded-xl shadow-lg shadow-violet-950/30 transition hover:scale-[1.02] active:scale-[0.98] border border-white/10"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Ask AI</span>
            </Link>
          )}

          {pdfUrl && item && (
            <a
              href={pdfUrl}
              download={item.fileName || "document.pdf"}
              aria-label="Download PDF"
              className="p-1.5 sm:p-2 rounded-xl bg-white/10 hover:bg-white/15 text-gray-300 hover:text-white transition border border-white/[0.06]"
              title="Download PDF"
            >
              <Download className="h-4 w-4" />
            </a>
          )}
        </div>
      </div>

      {/* Main Viewer Body */}
      <div className="flex-1 glass-card rounded-2xl overflow-hidden border border-white/[0.08] relative flex flex-col justify-center items-center">
        {isLoading && (
          <div className="flex flex-col items-center gap-3 text-gray-400">
            <Loader2 className="h-8 w-8 animate-spin text-violet-400" />
            <p className="text-xs font-medium">Streaming secure document blob...</p>
          </div>
        )}

        {error && !isLoading && (
          <div className="flex flex-col items-center gap-3 p-6 text-center max-w-md">
            <div className="p-3 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400">
              <AlertTriangle className="h-7 w-7" />
            </div>
            <h2 className="text-base font-bold text-white">Document Unavailable</h2>
            <p className="text-xs text-gray-400 leading-relaxed">{error}</p>
            <button
              onClick={() => navigate("/knowledge")}
              className="mt-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
            >
              Return to Knowledge Hub
            </button>
          </div>
        )}

        {pdfUrl && !isLoading && !error && (
          <>
            <div className="sm:hidden w-full flex items-center justify-between gap-2 px-3 py-2 bg-white/[0.04] border-b border-white/[0.08] text-[11px] text-gray-300">
              <span>Preview not loading on mobile?</span>
              <a
                href={pdfUrl}
                download={item?.fileName || "document.pdf"}
                className="font-semibold text-violet-300 hover:text-white underline flex-shrink-0"
              >
                Download PDF
              </a>
            </div>
            <iframe
              src={pdfUrl}
              title={item?.title || "PDF Document"}
              className="w-full h-full border-0 bg-neutral-900"
            />
          </>
        )}
      </div>
    </div>
  );
}
