# AetherOS — AI Personal Knowledge Operating System

AetherOS is a full-stack, multi-tenant **AI Personal Knowledge Operating System** that lets users ingest PDFs, web articles, GitHub repositories, and YouTube transcripts into a private searchable library, query them with grounded **Hybrid RAG** and an **Agent Mode**, and generate flashcards, quizzes, and Markdown study notes with strict source citations.

> **Portfolio Status:** Core backend, frontend, Atlas vector search, local/hosted embedding pipelines, and GridFS persistent storage are implemented and verified. Deployment is prepared for free-tier **Vercel + Render Free + MongoDB Atlas M0 + Upstash Redis + Cloudflare Workers AI + Groq**. See [Known Limitations](#free-tier-limitations--known-scope) for honest constraints.

---

## Problem Statement

Personal study notes, PDFs, documentation links, and video lectures live across disconnected apps and browser tabs. Keyword search misses semantic concepts, while generic LLM chatbots hallucinate without access to a user's private materials. AetherOS unifies ingestion, background indexing, tenant-isolated hybrid retrieval, grounded AI chat, and active recall study tools in one workspace.

---

## Verified Features

- **Authentication & Multi-Tenant Isolation:** Clerk authentication (`@clerk/react` + `@clerk/express`) with strict `userId` scoping across items, chunks, collections, memories, study sets, conversations, files, and knowledge graph queries.
- **Knowledge Ingestion Pipeline:** Asynchronous processing via BullMQ + Redis for:
  - **PDF files** (MIME + `%PDF-` magic-byte check, filename sanitization, path containment)
  - **Public web articles** (SSRF-hardened with manual redirect checks, pinned IP agent, content-type and size limits)
  - **GitHub repositories** (strict hostname/path validation, README extraction via raw + REST `/readme` fallback)
  - **YouTube links** (strict host validation, bounded transcript extraction)
- **Hybrid Semantic Retrieval (`Atlas $vectorSearch` + `$text` + RRF):**
  - 384-dimensional cosine vector search with pre-filtering on `userId`, optional `itemId`, and `embeddingVersion`
  - MongoDB `$text` keyword search merged via deterministic Reciprocal Rank Fusion (`k = 60`)
  - Graceful degraded keyword-only mode on vector outages and scoped JS cosine outage fallback
- **Direct RAG & Agent Mode:**
  - Streaming SSE chat with citation preservation (`itemId`, `chunkId`, safe `http:`/`https:` URLs only)
  - Document-specific scope lock (prevents multi-doc discovery drift when a PDF is selected)
  - Representative passage overview sampling for document summary questions
  - Prompt-injection delimiter quarantine and trusted-intent gating on memory mutations
  - AbortController cancellation, stop-generation control, and conversation switching race protection
- **Study Tools & Long-Term Memory:**
  - Auto-generated and on-demand **Flashcards** (keyboard flip), **Quizzes** (grading & persisted attempts), and **Markdown Study Notes**
  - Saved **Study Library** browser, in-flight request deduplication, and `429` model fallback (`qwen/qwen3.8-27b` → `openai/gpt-oss-20b`)
  - Long-term memory manager (add, search, edit, delete with conflict detection)
- **Knowledge Graph Overview:**
  - Backend entity/relation extraction (`extractGraphFromText` + `persistGraphData` with `chunkId` provenance) and BFS traversal/search APIs
  - Frontend **Knowledge Graph Overview** modal showing Documents, Collections, Tags, and Entities counts *(not a full interactive force-graph visualization)*
- **Dashboard & Analytics:** Real document counts (including GitHub items), accurate conversation-scoped message counts, distinct loading/empty/error/retry states, and mobile-responsive layout.
- **Browser Extension *(Optional Prototype)*:** Minimal MV3 popup (`extension/`) with `activeTab` permission only. It currently requires pasting a short-lived Clerk JWT manually and targets `http://localhost:5000`; it is provided as an optional development prototype rather than a production extension.

---

## Architecture & Technology Stack

```text
React 19 + Vite 8 + Tailwind v4 (Vercel)
        │  HTTPS + Fresh Clerk Bearer JWT + SSE Streaming
        ▼
Express 4 + TypeScript API (Render Free, Node 22 LTS)
  ├── Helmet, strict CORS allowlist, express-rate-limit, GET /api/health
  ├── MongoDB Atlas M0 (pkos / pkos_prod)
  │     ├── Standard collections: Item, Chunk, Collection, Conversation,
  │     │   Message, Memory, FlashcardSet, Quiz, Note, Activity,
  │     │   KnowledgeEntity, KnowledgeRelation
  │     ├── Atlas Vector Search index (vector_index, 384d cosine)
  │     └── MongoDB GridFS (pdf_files bucket, optional R2)
  ├── Upstash Redis + BullMQ Worker (isolated QUEUE_NAME)
  ├── Embeddings: Local ONNX (dev) | Cloudflare Workers AI (prod) | HF (optional)
  └── Groq LLM API (qwen/qwen3.8-27b + openai/gpt-oss-20b fallback)
```

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, `@tailwindcss/typography`, React Router v7, Axios, `react-markdown`, `remark-gfm`, Lucide Icons, Clerk (`@clerk/react`) |
| **Backend** | Node.js 22 LTS, Express 4, TypeScript, Mongoose 9, BullMQ 5, `ioredis`, Multer 2, Helmet 9, `express-rate-limit`, `pdf-parse`, `@mozilla/readability`, `jsdom`, `youtube-transcript`, Clerk (`@clerk/express`) |
| **Database & Storage** | MongoDB Atlas M0 (Vector Search + `$text` + GridFS), optional Cloudflare R2 (`@aws-sdk/client-s3`) |
| **AI & Embeddings** | Groq API, Cloudflare Workers AI (`@cf/baai/bge-small-en-v1.5`, `pooling: "cls"`), local CPU ONNX (`@huggingface/transformers` + `Xenova/bge-small-en-v1.5`, `q8`, `optionalDependencies`), optional Hugging Face Inference API |
| **Tooling** | `oxlint`, `tsx`, Docker (`node:22-slim`), GitHub Actions CI, Vercel (`client/vercel.json`), Render (`render.yaml`) |

---

## Document Processing & RAG Pipelines

1. **Ingestion (`POST /api/items/upload` or `/api/items/link`):** Validates auth, rate limit, ownership of optional `collectionId`, PDF magic bytes (or SSRF checks), stores PDF persistently (`gridfs` / `r2`, or local disk in dev only), creates an `Item` (`pending`), enqueues a BullMQ job with bounded timeout, and returns immediately (`201`).
2. **Async Worker (`processDocumentJob`):** Extracts text → splits into chunks → generates 384-d CLS-pooled L2-normalized embeddings stamped with `embeddingVersion` → atomically replaces item chunks (`deleteMany` + `insertMany`) → generates AI summary & tags → marks `ready` → generates study sets & knowledge graph entities/relations (non-blocking, with real `chunkId` provenance).
3. **Retrieval & Answer Generation:** Contextualizes follow-ups → embeds query with BGE instruction prefix → runs Atlas `$vectorSearch` (pre-filtered by `userId`, optional `itemId`, and `embeddingVersion`) + `$text` keyword search in parallel → fuses via RRF → injects untrusted-data trust boundaries → streams grounded Groq response with citations.

---

## Embedding Providers

| Provider | Env Setting | Model | Version Stamp | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Local ONNX (CPU)** | `EMBEDDING_PROVIDER=local` | `Xenova/bge-small-en-v1.5` (`q8`) | `bge-small-en-v1.5:local:q8:384` | Local development (default outside production; zero API calls) |
| **Cloudflare Workers AI** | `EMBEDDING_PROVIDER=cloudflare` | `@cf/baai/bge-small-en-v1.5` (`pooling: "cls"`) | `bge-small-en-v1.5:cf:cls:384` | Hosted production / Render Free (10K Neurons/day free, no card) |
| **Hugging Face API** | `EMBEDDING_PROVIDER=huggingface` | `BAAI/bge-small-en-v1.5` (`hf-inference`) | `bge-small-en-v1.5:hf:384` | Optional *(requires HF billing verification)* |

`@huggingface/transformers` is listed under `optionalDependencies` and **dynamically imported only** when `provider === "local"`. Hosted builds run `npm ci --omit=optional` so native ONNX binaries are never installed or loaded in production.

Cross-provider vector mixing is **disabled by default** (`embeddingVersion` pre-filtering).

---

## Persistent Storage (`GridFS` & Optional `R2`)

- **`STORAGE_PROVIDER=gridfs` (default free-tier production mode, no card required):** Stores PDFs in MongoDB GridFS bucket `pdf_files` with default hard limits of **`5 MB`** per file, **`25 MB`** per user, and **`100 MB`** total app budget, guarded by a serialized mutex plus post-write overshoot cleanup. Ownership is verified on upload, download, extraction, retry, and delete.
- **`STORAGE_PROVIDER=r2` (optional, 10 GB/mo free, requires card on file):** Uses S3-compatible Cloudflare R2 with bounded 10s timeouts.
- **Fail-closed production guarantee:** When `NODE_ENV=production`, the backend refuses to silently write permanent files to ephemeral local disk.

---

## Local Setup

### Prerequisites
- **Node.js 22 LTS** (`.nvmrc` pinned to `22`)
- MongoDB Atlas M0 cluster with `vector_index` created (see [VECTOR_SEARCH_INDEX.md](./VECTOR_SEARCH_INDEX.md))
- Redis instance (local or Upstash Free with clean `rediss://...` URI)
- Clerk test application keys & Groq API key

### 1. Configure Environment
Copy `.env.example` values into `server/.env` and `client/.env.local` (never commit real `.env` files).

### 2. Install & Run (Two PowerShell Terminals)
```powershell
# Terminal 1 — Backend (http://localhost:5000)
cd server
npm install
npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd client
npm install
npm run dev
```

### 3. Health Checks
```powershell
Invoke-RestMethod -Uri "http://localhost:5000/api/health/live"
Invoke-RestMethod -Uri "http://localhost:5000/api/health"
```

---

## Deployment Configuration

- **Frontend (Vercel):** Set Root Directory to `client`. [client/vercel.json](./client/vercel.json) configures SPA rewrites (`/* -> /index.html`). Set `VITE_CLERK_PUBLISHABLE_KEY` and `VITE_API_URL`.
- **Backend (Render Free):** Use [render.yaml](./render.yaml) (or matching Web Service settings): `rootDir: server`, `buildCommand: npm ci --include=dev --include=optional && npm run build`, `startCommand: npm run start`, `healthCheckPath: /api/health/live`, `TRUST_PROXY_HOPS=1`, `QUEUE_NAME=document-processing-prod`, `EMBEDDING_PROVIDER=cloudflare`, `STORAGE_PROVIDER=gridfs`. Optional dependencies are kept during install so PDF.js retains its native Canvas binding; the local ONNX model is never initialized when `EMBEDDING_PROVIDER=cloudflare`.
- **Separate Production DB:** Set Render's `MONGODB_URI` to a separate database name (e.g., `/pkos_prod?...`) and create `vector_index` on `pkos_prod.chunks` using [VECTOR_SEARCH_INDEX.md](./VECTOR_SEARCH_INDEX.md).
- **Docker:** [Dockerfile](./Dockerfile) uses `node:22-slim` with `npm ci --include=dev --include=optional` / `npm ci --omit=dev --include=optional` (keeping PDF.js native Canvas support while using `EMBEDDING_PROVIDER=cloudflare`).
- **Clerk:** Add your production Vercel URL as an allowed origin/redirect URL in Clerk Dashboard.

### Key Environment Variables (Names Only)
- **Server:** `NODE_ENV`, `PORT`, `MONGODB_URI`, `REDIS_URL`, `QUEUE_NAME`, `CLIENT_URL` (comma-separated exact origins), `TRUST_PROXY_HOPS`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_FALLBACK_MODEL`, `EMBEDDING_PROVIDER`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_EMBEDDING_MODEL`, `STORAGE_PROVIDER`, `GRIDFS_BUCKET_NAME`, `GRIDFS_MAX_FILE_BYTES`, `GRIDFS_USER_QUOTA_BYTES`, `GRIDFS_APP_BUDGET_BYTES` (optional: `HF_TOKEN`, `R2_*`, `TAVILY_API_KEY`, `ADMIN_USER_IDS`).
- **Client:** `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_API_URL`.

---

## Security & Tenant Isolation

- Clerk JWT verification on protected API routes; ownership enforced on items, collections, chunks, GridFS/R2 files, memories, study sets, conversations, and graph traversal.
- Helmet security headers, strict CORS allowlist (no wildcards), per-user & pre-auth IP rate limiting (`429` + `Retry-After`), input/ObjectId validation, sanitized error responses.
- SSRF protection on web ingestion (blocks private/loopback/link-local IPv4/IPv6, pins resolved IP, manual redirect checks, bounded timeouts & sizes).
- PDF magic-byte verification, traversal-safe filenames, and untrusted-content delimiter quarantine against prompt injection.
- Production dependency audit (`npm audit --omit=dev`): **`0` critical, `0` high** on both `server/` (`5` moderate deferred) and `client/` (`2` moderate deferred).

---

## Verified Benchmarks & Tests

| Measurement | Result |
| :--- | :--- |
| Local ONNX `q8` model cache | `33.12 MB` (`server/.cache/huggingface`, gitignored) |
| Local ONNX warm load / single query / 29 chunks | `378 ms` / `28 ms` / `636 ms` (`21.9 ms/chunk`) |
| Local ONNX full backend RSS | `409.6 MB` *(dev / ≥1 GB RAM hosts only)* |
| **Hosted production backend RSS** (`cloudflare` + `gridfs`) | **`158.9 MB`** (`86.8 MB` heap) |
| Cloudflare vs. Local `q8` cosine parity (8 passages + 3 queries) | min `0.9963`, avg **`0.9969`**, max `0.9978`; **`3/3` exact top-3 ranking** |
| Legacy migration (`pkos.chunks`, 47 real chunks) | `0.9926`–`0.9982` cosine parity, transactional backup outside Git |
| Live Atlas `$vectorSearch` (scoped / global hybrid) | `83–159 ms`, `0` fallback warnings, `0` cross-user leaks |

**Passing Test Suites & Builds:** `testDeploymentProviders.ts` (6/6), `testLocalEmbeddings.ts` (6/6), `testPhase1BSecurityAndStreaming.ts` (14/14), `testPhase2Reliability.ts` (12/12), `testVectorSearchAndTenantIsolation.ts` (6/6), `testPromptInjectionTrustBoundary.ts` (6/6), live isolated GridFS integration test (upload/download/extract/isolation/quota/reconnect/delete), `client` `oxlint` + `tsc` + `vite build`, and `server` `tsc` + `npm run build`.

---

## Free-Tier Limitations & Known Scope

- **Render Free cold starts:** Sleeps after ~15 minutes of inactivity; first request takes ~30–60s to wake. Background BullMQ jobs resume on wake.
- **In-memory rate limiting & study dedup:** Resets on restart and assumes a single backend instance.
- **MongoDB Atlas M0 (512 MB shared):** GridFS enforces `5 MB/PDF`, `25 MB/user`, and `100 MB` app budget so uploaded files do not exhaust database space.
- **Groq free-tier TPM limits:** Heavy back-to-back calls may hit `429`, absorbed via bounded fallback to `openai/gpt-oss-20b`.
- **Knowledge Graph UI:** Displays an overview summary (Documents, Collections, Tags, Entities); interactive force-graph zoom/pan is out of scope for this release.
- **Browser Extension:** Optional MV3 prototype requiring manual JWT paste and `localhost:5000`.
- **Pending DB maintenance (non-blocking):** `pkos.chunks` still contains 27 legacy orphan chunks and 7 empty synthetic test chunks from earlier development (intentionally untouched; does not affect production `pkos_prod`).

---

## License

Portfolio project — no formal open-source license file is currently included.
