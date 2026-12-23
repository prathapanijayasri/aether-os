import { useAuth, SignUpButton } from "@clerk/react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Sparkles,
  FileText,
  Link as LinkIcon,
  Bot,
  Library,
  Search,
  ShieldCheck,
  Zap,
  Cpu,
  Layers,
  Database,
  MessageSquare,
  LayoutDashboard,
} from "lucide-react";

export default function Landing() {
  const { isSignedIn } = useAuth();

  const workflowSteps = [
    {
      step: "01",
      title: "Ingest PDFs & Web Links",
      description: "Save web articles and PDF files directly into your secure personal workspace.",
      icon: <FileText className="w-5 h-5 text-violet-400" />,
    },
    {
      step: "02",
      title: "Content Extraction",
      description: "Intelligent DOM & PDF text extraction with fallbacks and metadata normalization.",
      icon: <Zap className="w-5 h-5 text-sky-400" />,
    },
    {
      step: "03",
      title: "Context-Aware Chunking",
      description: "Text is partitioned into 1,000-character windows with 200-character overlap.",
      icon: <Layers className="w-5 h-5 text-indigo-400" />,
    },
    {
      step: "04",
      title: "Dense Embeddings",
      description: "384-dimensional semantic vectors calculated with BAAI/bge-small-en-v1.5.",
      icon: <Cpu className="w-5 h-5 text-emerald-400" />,
    },
    {
      step: "05",
      title: "Atlas Vector Search",
      description: "MongoDB Atlas indexes embeddings for instantaneous vector & hybrid retrieval.",
      icon: <Database className="w-5 h-5 text-amber-400" />,
    },
    {
      step: "06",
      title: "Grounded AI Synthesis",
      description: "Receive sourced answers synthesized by Groq LLMs with grounded source citations.",
      icon: <MessageSquare className="w-5 h-5 text-rose-400" />,
    },
  ];

  return (
    <div className="relative isolate pt-2 flex flex-col items-center space-y-16 sm:space-y-20 pb-12 max-w-7xl mx-auto">
      {/* Background radial glow */}
      <div
        className="absolute inset-x-0 -top-40 -z-10 transform-gpu overflow-hidden blur-3xl sm:-top-80 pointer-events-none"
        aria-hidden="true"
      >
        <div className="relative left-[calc(50%-11rem)] aspect-[1155/678] w-[36rem] -translate-x-1/2 rotate-[30deg] bg-gradient-to-tr from-[#7c3aed] to-[#3b82f6] opacity-25 sm:left-[calc(50%-30rem)] sm:w-[72rem]"></div>
      </div>

      {/* Hero Section */}
      <div className="text-center max-w-4xl mt-3 sm:mt-8 space-y-4 sm:space-y-6 px-2">
        <div className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-full bg-violet-500/10 border border-violet-500/25 text-violet-300 text-[11px] sm:text-xs font-semibold shadow-sm">
          <Sparkles className="w-3.5 h-3.5 text-violet-400" /> Personal Knowledge Operating System
        </div>

        <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-tight">
          Your Personal Knowledge <br />
          <span className="gradient-text">Operating System</span>
        </h1>

        <p className="text-xs sm:text-base lg:text-lg text-gray-400 font-normal max-w-2xl mx-auto leading-relaxed">
          Store documents, execute hybrid vector search, and query your personal knowledge base with grounded AI synthesis.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center items-stretch sm:items-center pt-2">
          <Link
            to="/assistant"
            className="w-full sm:w-auto px-6 py-2.5 sm:px-7 sm:py-3 text-xs sm:text-sm font-semibold bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white rounded-xl shadow-lg shadow-violet-900/30 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 border border-white/10"
          >
            Open AI Assistant <Bot className="w-4 h-4" />
          </Link>
          <Link
            to="/knowledge"
            className="w-full sm:w-auto px-6 py-2.5 sm:px-7 sm:py-3 text-xs sm:text-sm font-semibold glass-card hover:bg-white/10 text-gray-200 border border-white/10 rounded-xl transition-all flex items-center justify-center gap-2"
          >
            Browse Knowledge Hub <Library className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* Modern Quick Action Cards (4 Cards) */}
      <div className="max-w-6xl w-full">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
          <Link
            to="/knowledge"
            className="glass-card glass-card-hover p-4 sm:p-6 rounded-2xl border border-white/[0.08] hover:border-violet-500/40 transition-all group flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-violet-600/15 border border-violet-500/30 flex items-center justify-center text-violet-400 group-hover:scale-110 transition-transform">
                <FileText className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white">Upload PDF</h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                Extract and index content from local PDF files with vector embeddings.
              </p>
            </div>
            <div className="mt-4 text-xs font-semibold text-violet-400 group-hover:text-violet-300 flex items-center gap-1">
              Upload PDF <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </Link>

          <Link
            to="/knowledge"
            className="glass-card glass-card-hover p-6 rounded-2xl border border-white/[0.08] hover:border-sky-500/40 transition-all group flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 group-hover:scale-110 transition-transform">
                <LinkIcon className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white">Save Link</h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                Save articles and documentation URLs for automated background indexing.
              </p>
            </div>
            <div className="mt-4 text-xs font-semibold text-sky-400 group-hover:text-sky-300 flex items-center gap-1">
              Save Link <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </Link>

          <Link
            to="/assistant"
            className="glass-card glass-card-hover p-6 rounded-2xl border border-white/[0.08] hover:border-violet-500/40 transition-all group flex flex-col justify-between bg-gradient-to-br from-violet-950/20 to-indigo-950/20"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-300 group-hover:scale-110 transition-transform">
                <Bot className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white">Ask AI</h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                Chat with your knowledge base using grounded Groq AI models.
              </p>
            </div>
            <div className="mt-4 text-xs font-semibold text-violet-300 group-hover:text-white flex items-center gap-1">
              Launch Assistant <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </Link>

          <Link
            to="/knowledge"
            className="glass-card glass-card-hover p-6 rounded-2xl border border-white/[0.08] hover:border-emerald-500/40 transition-all group flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 group-hover:scale-110 transition-transform">
                <Library className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white">Browse Knowledge</h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                Organize, search, and review your personal document collection.
              </p>
            </div>
            <div className="mt-4 text-xs font-semibold text-emerald-400 group-hover:text-emerald-300 flex items-center gap-1">
              Open Library <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </Link>
        </div>
      </div>

      {/* How AetherOS Works (Horizontal Timeline) */}
      <div className="max-w-6xl w-full space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">How AetherOS Works</h2>
          <p className="text-xs text-gray-400">An automated RAG pipeline for your personal document database.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {workflowSteps.map((step) => (
            <div
              key={step.step}
              className="glass-card p-5 rounded-2xl border border-white/[0.08] space-y-3 relative overflow-hidden group hover:border-violet-500/30 transition-all"
            >
              <div className="flex items-center justify-between">
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                  {step.icon}
                </div>
                <span className="text-xs font-bold font-mono px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 border border-violet-500/20">
                  STEP {step.step}
                </span>
              </div>
              <h3 className="text-sm font-bold text-white tracking-tight">{step.title}</h3>
              <p className="text-xs text-gray-400 leading-relaxed">{step.description}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Features Section (4 Feature Cards) */}
      <div className="max-w-6xl w-full space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Platform Features</h2>
          <p className="text-xs text-gray-400">Designed for speed, accuracy, and total data isolation.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="glass-card p-6 rounded-2xl border border-white/[0.08] space-y-3 hover:border-violet-500/30 transition">
            <div className="p-3 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 w-fit">
              <Search className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Hybrid AI Search</h3>
            <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">
              Reciprocal rank fusion combining semantic vector search (384 dimensions) and exact keyword retrieval over your private data.
            </p>
          </div>

          <div className="glass-card p-6 rounded-2xl border border-white/[0.08] space-y-3 hover:border-sky-500/30 transition">
            <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 w-fit">
              <Library className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Knowledge Hub & Folders</h3>
            <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">
              Organize PDFs and web articles into color-coded collections with instantaneous full-text, tag filtering, and vector access.
            </p>
          </div>

          <div className="glass-card p-6 rounded-2xl border border-white/[0.08] space-y-3 hover:border-emerald-500/30 transition">
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 w-fit">
              <Sparkles className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Automated Study Generators</h3>
            <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">
              Generate interactive flashcards, self-grading quizzes, and markdown study notes automatically from any uploaded document.
            </p>
          </div>

          <div className="glass-card p-6 rounded-2xl border border-white/[0.08] space-y-3 hover:border-rose-500/30 transition">
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 w-fit">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Private Multi-Tenant Isolation</h3>
            <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">
              Every user's data remains strictly isolated through enforced Clerk authentication and database-level user ID filtering.
            </p>
          </div>
        </div>
      </div>

      {/* Call To Action (CTA Section) */}
      <div className="max-w-4xl w-full glass-card p-8 sm:p-10 rounded-3xl border border-violet-500/30 text-center space-y-5 bg-gradient-to-b from-violet-950/20 to-black/40 shadow-2xl">
        <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
          Ready to explore your knowledge?
        </h2>
        <p className="text-xs sm:text-sm text-gray-300 max-w-md mx-auto leading-relaxed">
          Start uploading documents, organizing saved links, and generating grounded AI answers in seconds.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center items-center pt-2">
          {isSignedIn ? (
            <>
              <Link
                to="/dashboard"
                className="w-full sm:w-auto px-6 py-2.5 text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/10 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <LayoutDashboard className="w-4 h-4" /> Open Dashboard
              </Link>
              <Link
                to="/assistant"
                className="w-full sm:w-auto px-6 py-2.5 text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white rounded-xl shadow-lg shadow-violet-950/40 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <Bot className="w-4 h-4" /> Start Chatting
              </Link>
            </>
          ) : (
            <SignUpButton mode="modal">
              <button className="px-8 py-3 text-xs sm:text-sm font-semibold bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white rounded-xl shadow-lg shadow-violet-900/40 transition flex items-center justify-center gap-2 cursor-pointer border border-white/10">
                Create Free Account <ArrowRight className="w-4 h-4" />
              </button>
            </SignUpButton>
          )}
        </div>
      </div>
    </div>
  );
}
