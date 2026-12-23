import { useCallback, useEffect, useState } from "react";
import { useAuth, useUser } from "@clerk/react";
import { Link } from "react-router-dom";
import {
  Bot,
  ArrowRight,
  Loader2,
  Sparkles,
  BookOpen,
  CheckCircle2,
  HelpCircle,
  Trophy,
  Activity as ActivityIcon,
  Layers,
  Clock,
  FileText,
  TrendingUp,
  Folder,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import type { AnalyticsStats } from "../lib/itemsApi";
import { getAnalyticsStats } from "../lib/itemsApi";

function formatRelativeTime(dateStr: string) {
  const date = new Date(dateStr);
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export default function Dashboard() {
  const { getToken } = useAuth();
  const { user, isLoaded: isUserLoaded } = useUser();
  const [stats, setStats] = useState<AnalyticsStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboardData = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setError(null);
      const token = await getToken();
      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }
      const fetchedStats = await getAnalyticsStats(token);
      setStats(fetchedStats);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error ||
        err?.message ||
        "Unable to load dashboard analytics right now.";
      setError(msg);
      // Preserve previously loaded valid stats on transient refresh failures
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (isUserLoaded && user) {
      loadDashboardData(false);
    } else if (isUserLoaded && !user) {
      setIsLoading(false);
    }
  }, [user, isUserLoaded, loadDashboardData]);

  const pdfCount = stats?.typeCounts?.pdf ?? 0;
  const webAndYoutubeCount =
    (stats?.typeCounts?.link ?? 0) + (stats?.typeCounts?.youtube ?? 0);
  const githubCount = stats?.typeCounts?.github ?? 0;

  return (
    <div className="space-y-5 sm:space-y-8 animate-fade-in max-w-7xl mx-auto">
      {/* Workspace Header */}
      <div className="glass-card p-4 sm:p-7 rounded-2xl border border-white/[0.08] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/20 text-violet-300 inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-violet-400" /> Workspace Overview
            </span>
          </div>
          <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-white truncate">
            Welcome back,{" "}
            <span className="gradient-text">
              {user?.firstName || user?.fullName || "Learner"}
            </span>
          </h1>
          <p className="text-gray-400 text-xs sm:text-sm mt-1 max-w-xl leading-relaxed">
            Overview of your ingested knowledge sources, vector index, study progress, and assistant activity.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => loadDashboardData(Boolean(stats))}
            disabled={isLoading || isRefreshing}
            aria-label="Refresh dashboard analytics"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-gray-200 text-xs font-medium transition disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Isolated Index</span>
          </div>
        </div>
      </div>

      {/* Inline error banner when previously loaded data is preserved */}
      {error && stats && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span className="truncate">
              Refresh failed ({error}). Showing your last loaded statistics.
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadDashboardData(true)}
            className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-semibold transition cursor-pointer flex-shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial Loading State */}
      {isLoading && !stats ? (
        <div
          role="status"
          aria-live="polite"
          className="glass-card p-10 sm:p-14 rounded-2xl border border-white/[0.08] flex flex-col items-center justify-center gap-3 text-gray-400"
        >
          <Loader2 className="w-7 h-7 animate-spin text-violet-400" />
          <p className="text-xs sm:text-sm font-medium">Loading workspace analytics...</p>
        </div>
      ) : error && !stats ? (
        /* Full Error State (no infinite spinner!) */
        <div
          role="alert"
          className="glass-card p-10 sm:p-14 rounded-2xl border border-rose-500/20 flex flex-col items-center justify-center text-center gap-3"
        >
          <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <h2 className="text-base font-bold text-white">Unable to load analytics</h2>
          <p className="text-xs sm:text-sm text-gray-400 max-w-md">{error}</p>
          <button
            type="button"
            onClick={() => loadDashboardData(false)}
            className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : stats ? (
        <>
          {/* KPI Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
            {/* Total Documents */}
            <div className="glass-card glass-card-hover p-4 sm:p-5 rounded-2xl border border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  Documents
                </span>
                <div className="p-2 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400">
                  <BookOpen className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-3">
                <span className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  {stats.totalDocuments}
                </span>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-400 mt-1.5 font-medium">
                  <span className="text-violet-300">{pdfCount} PDFs</span>
                  <span>•</span>
                  <span className="text-sky-300">{webAndYoutubeCount} Links</span>
                  <span>•</span>
                  <span className="text-indigo-300">{githubCount} GitHub</span>
                </div>
              </div>
            </div>

            {/* Indexed Chunks */}
            <div className="glass-card glass-card-hover p-4 sm:p-5 rounded-2xl border border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  Indexed Chunks
                </span>
                <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                  <Layers className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-3">
                <span className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  {stats.totalChunks}
                </span>
                <p className="text-xs text-emerald-300/90 mt-1.5 font-medium flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5" /> 384-dim embeddings
                </p>
              </div>
            </div>

            {/* Study Sets & Quizzes */}
            <div className="glass-card glass-card-hover p-4 sm:p-5 rounded-2xl border border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  Study Sets
                </span>
                <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                  <Trophy className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-3">
                <span className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  {stats.studyMetrics.flashcardSetsCount + stats.studyMetrics.quizzesCount}
                </span>
                <p className="text-xs text-gray-400 mt-1.5 font-medium">
                  {stats.studyMetrics.totalQuizAttempts > 0 ? (
                    <>
                      Avg Quiz Score:{" "}
                      <span className="text-amber-300 font-semibold">
                        {stats.studyMetrics.avgQuizScore}%
                      </span>
                    </>
                  ) : (
                    <span>{stats.studyMetrics.notesCount} study notes saved</span>
                  )}
                </p>
              </div>
            </div>

            {/* AI Messages */}
            <div className="glass-card glass-card-hover p-4 sm:p-5 rounded-2xl border border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  AI Messages
                </span>
                <div className="p-2 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
                  <Bot className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-3">
                <span className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  {stats.aiMetrics.messagesCount}
                </span>
                <p className="text-xs text-gray-400 mt-1.5 font-medium">
                  Across {stats.aiMetrics.conversationsCount} chat session
                  {stats.aiMetrics.conversationsCount === 1 ? "" : "s"}
                </p>
              </div>
            </div>
          </div>

          {/* Empty Library Onboarding Callout */}
          {stats.totalDocuments === 0 && (
            <div className="glass-card p-6 rounded-2xl border border-violet-500/20 bg-violet-950/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-white">Your knowledge base is empty</h2>
                <p className="text-xs text-gray-400 mt-1">
                  Upload a PDF or save a website, YouTube video, or GitHub repository to start indexing and chatting.
                </p>
              </div>
              <Link
                to="/knowledge"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition flex-shrink-0"
              >
                Add First Document <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}

          {/* Quick Action Launchpad */}
          <div className="space-y-3">
            <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
              Quick Actions
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              <Link
                to="/knowledge"
                className="glass-card glass-card-hover p-5 rounded-2xl border border-white/[0.08] flex flex-col justify-between"
              >
                <div className="flex items-center gap-3.5">
                  <div className="p-3 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400">
                    <Folder className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-sm">Knowledge Hub</h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Upload PDFs, ingest URLs & manage collections
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-end text-xs font-semibold text-violet-300">
                  Open Hub <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </div>
              </Link>

              <Link
                to="/assistant"
                className="glass-card glass-card-hover p-5 rounded-2xl border border-white/[0.08] flex flex-col justify-between"
              >
                <div className="flex items-center gap-3.5">
                  <div className="p-3 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
                    <Bot className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-sm">AI Assistant</h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Direct RAG & Agent Mode with citations
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-end text-xs font-semibold text-indigo-300">
                  Open Assistant <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </div>
              </Link>

              <Link
                to="/knowledge"
                className="glass-card glass-card-hover p-5 rounded-2xl border border-white/[0.08] flex flex-col justify-between"
              >
                <div className="flex items-center gap-3.5">
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-sm">Study Tools</h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Flashcards, quizzes & Markdown study notes
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-end text-xs font-semibold text-emerald-300">
                  Browse Materials <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </div>
              </Link>
            </div>
          </div>

          {/* Activity Feed & Tag Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            <div className="lg:col-span-2 glass-card p-5 sm:p-6 rounded-2xl border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
                <h2 className="font-bold text-sm text-white flex items-center gap-2">
                  <ActivityIcon className="w-4 h-4 text-violet-400" /> Activity Timeline
                </h2>
                <span className="text-xs text-gray-400">Recent Events</span>
              </div>

              {stats.recentActivities.length === 0 ? (
                <p className="text-xs text-gray-400 py-6 text-center">
                  No recent activities logged yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {stats.recentActivities.map((act) => (
                    <div
                      key={act._id}
                      className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-start gap-3 text-xs hover:border-white/15 transition-colors"
                    >
                      <div className="p-2 rounded-lg bg-violet-600/10 border border-violet-500/20 text-violet-400 mt-0.5 flex-shrink-0">
                        {act.action.includes("document") ? (
                          <FileText className="w-3.5 h-3.5" />
                        ) : act.action.includes("flashcards") ? (
                          <Sparkles className="w-3.5 h-3.5" />
                        ) : act.action.includes("quiz") ? (
                          <HelpCircle className="w-3.5 h-3.5" />
                        ) : (
                          <Layers className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 font-medium text-white">
                          <span className="truncate">{act.title}</span>
                          <span className="text-[10px] text-gray-400 flex items-center gap-1 font-mono flex-shrink-0">
                            <Clock className="w-3 h-3 text-gray-500" />{" "}
                            {formatRelativeTime(act.createdAt)}
                          </span>
                        </div>
                        <p className="text-[10px] text-gray-400 mt-0.5 uppercase tracking-wider font-semibold">
                          {act.action.replace(/_/g, " ")}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-1 glass-card p-5 sm:p-6 rounded-2xl border border-white/[0.08] space-y-4">
              <div className="pb-3 border-b border-white/[0.06]">
                <h2 className="font-bold text-sm text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-indigo-400" /> Top Knowledge Topics
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">AI-classified topic distribution</p>
              </div>

              {stats.topTags.length === 0 ? (
                <p className="text-xs text-gray-400 py-6 text-center">
                  Tags will appear here as documents finish processing.
                </p>
              ) : (
                <div className="space-y-3">
                  {stats.topTags.map((item) => (
                    <div key={item.tag} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-gray-200 truncate">#{item.tag}</span>
                        <span className="text-violet-300 font-semibold font-mono text-[11px] flex-shrink-0">
                          {item.count} {item.count === 1 ? "doc" : "docs"}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/5 overflow-hidden">
                        <div
                          className="h-full bg-violet-500 rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, (item.count / Math.max(1, stats.totalDocuments)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
