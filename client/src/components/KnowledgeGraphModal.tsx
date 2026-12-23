import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@clerk/react";
import { X, Network, RefreshCw, Info, Loader2 } from "lucide-react";
import type { KnowledgeGraphData } from "../lib/itemsApi";
import { getKnowledgeGraphData } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";

interface Props {
  onClose: () => void;
}

export default function KnowledgeGraphModal({ onClose }: Props) {
  const { getToken } = useAuth();
  const [graphData, setGraphData] = useState<KnowledgeGraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadGraph = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const token = await getToken();
      if (!token) throw new Error("Session expired. Please sign in again.");
      const data = await getKnowledgeGraphData(token);
      setGraphData(data);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to load knowledge graph");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    loadGraph();
  }, [loadGraph]);

  return (
    <ModalFrame onClose={onClose} ariaLabel="Knowledge Graph Overview" maxWidthClass="max-w-4xl">
      <div className="bg-[#12141a] border border-white/10 rounded-2xl w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-5 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-white/5 pb-4 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex-shrink-0">
              <Network className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-base sm:text-lg text-white truncate">Knowledge Graph Overview</h2>
              <p className="text-xs text-gray-400 truncate">
                Summary of connected documents, collections, and extracted tags
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={loadGraph}
              aria-label="Refresh knowledge graph"
              className="p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close knowledge graph"
              className="p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-20 flex flex-col items-center gap-2 text-gray-400 text-sm">
            <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
            <span>Loading knowledge graph summary...</span>
          </div>
        ) : error ? (
          <div role="alert" className="py-16 text-center text-rose-300 text-sm flex flex-col items-center gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadGraph}
              className="px-4 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs text-white transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : !graphData || graphData.nodes.length === 0 ? (
          <div className="py-20 text-center text-gray-400 text-sm">
            No knowledge entities or documents found yet. Upload documents or save links to populate your graph.
          </div>
        ) : (
          <div className="min-h-[320px] w-full rounded-2xl bg-black/40 border border-white/10 p-5 flex flex-col justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <span className="flex items-center gap-1.5 text-violet-300">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-500" />
                Documents ({graphData.nodes.filter((n) => n.type === "document").length})
              </span>
              <span className="flex items-center gap-1.5 text-purple-300">
                <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                Collections ({graphData.nodes.filter((n) => n.type === "collection").length})
              </span>
              <span className="flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Tags ({graphData.nodes.filter((n) => n.type === "tag").length})
              </span>
              <span className="flex items-center gap-1.5 text-emerald-300">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                Entities ({graphData.nodes.filter((n) => n.type === "entity").length})
              </span>
            </div>

            <div className="my-auto flex flex-wrap items-center justify-center gap-2.5 py-4">
              {graphData.nodes.map((node) => (
                <span
                  key={node.id}
                  className="px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5"
                  style={{
                    backgroundColor: `${node.color || "#8B5CF6"}18`,
                    borderColor: `${node.color || "#8B5CF6"}66`,
                    color: node.color || "#e5e7eb",
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: node.color || "#8B5CF6" }}
                  />
                  {node.label}
                </span>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] text-gray-400 border-t border-white/5 pt-2.5">
              <span className="flex items-center gap-1">
                <Info className="w-3.5 h-3.5" /> Connected edges in graph: {graphData.links.length}
              </span>
              <span>Full interactive force-graph visualization planned for a future milestone.</span>
            </div>
          </div>
        )}
      </div>
    </ModalFrame>
  );
}
