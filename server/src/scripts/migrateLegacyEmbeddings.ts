/**
 * Safe, Idempotent, Reversible Legacy Embedding Migration Script
 *
 * Usage:
 *   Dry run (DEFAULT, read-only, ZERO database writes):
 *     npx tsx src/scripts/migrateLegacyEmbeddings.ts --dry-run
 *
 *   Apply migration (requires explicit --apply; writes backup outside Git first):
 *     npx tsx src/scripts/migrateLegacyEmbeddings.ts --apply --backup-file "C:\path\outside\repo\backup.json"
 *
 *   Rollback migration from backup:
 *     npx tsx src/scripts/migrateLegacyEmbeddings.ts --rollback --backup-file "C:\path\outside\repo\backup.json"
 *
 * Guarantees:
 * - Only touches chunks with a valid existing parent Item, matching userId,
 *   non-empty text, valid existing 384-d embedding, and missing/different embeddingVersion.
 * - Never touches orphan chunks or empty synthetic test chunks (dims === 0).
 * - Never re-downloads URLs or re-uploads PDFs.
 * - Preserves _id, itemId, userId, chunkIndex, text, createdAt, study docs, and chat history.
 * - Optimistic concurrency filter checks exact text + ownership + version != target.
 * - Uses MongoDB transaction when applying (Atlas replica set).
 */

import dotenv from "dotenv";
dotenv.config();

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import mongoose from "mongoose";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import {
  EMBEDDING_DIMENSIONS,
  generateEmbedding,
  getEmbeddingMetadata,
  validateEmbeddingVector,
} from "../services/ai/embeddingService.js";
import { loadLocalEmbeddingPipeline } from "../services/ai/localEmbeddingProvider.js";

const REPO_ROOT = path.resolve(process.cwd(), "..");

interface BackupEntry {
  _id: string;
  itemId: string;
  userId: string;
  chunkIndex: number;
  text: string;
  hadEmbedding: boolean;
  embedding?: number[];
  embeddingProvider?: string;
  embeddingModel?: string;
  embeddingVersion?: string;
}

interface BackupFile {
  createdAt: string;
  database: string;
  targetVersion: string;
  targetModel: string;
  count: number;
  entries: BackupEntry[];
}

function restrictWindowsBackupAcl(filePath: string): string {
  if (process.platform !== "win32") {
    fs.chmodSync(filePath, 0o600);
    return "posix-0600";
  }
  const userName = process.env.USERNAME || os.userInfo().username;
  if (!userName) {
    throw new Error("Could not determine Windows username to restrict backup ACL.");
  }
  execFileSync(
    "icacls",
    [filePath, "/inheritance:r", "/grant:r", `${userName}:(F)`],
    { stdio: "pipe" }
  );
  const aclOutput = execFileSync("icacls", [filePath], { encoding: "utf8" }).trim();
  return aclOutput.replace(/\s+/g, " ");
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function isInsideRepo(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  const rel = path.relative(REPO_ROOT, resolved);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function discoverCandidates(targetVersion: string) {
  const allItems = await Item.find({}).select("_id userId title type status").lean();
  const itemMap = new Map<string, any>(allItems.map((it: any) => [String(it._id), it]));

  const allChunks = await Chunk.find({})
    .sort({ itemId: 1, chunkIndex: 1 })
    .select("_id itemId userId chunkIndex text embedding embeddingProvider embeddingModel embeddingVersion")
    .lean();

  const eligible: any[] = [];
  const alreadyMigrated: any[] = [];
  const orphans: any[] = [];
  const syntheticEmpty: any[] = [];
  const emptyTextSkipped: any[] = [];
  const ownerMismatchSkipped: any[] = [];
  const otherVersionSkipped: any[] = [];

  for (const c of allChunks as any[]) {
    const parent = itemMap.get(String(c.itemId));
    const dims = Array.isArray(c.embedding) ? c.embedding.length : -1;

    if (!parent) {
      orphans.push(c);
      continue;
    }
    if (parent.userId !== c.userId) {
      ownerMismatchSkipped.push(c);
      continue;
    }
    if (dims === 0) {
      syntheticEmpty.push(c);
      continue;
    }
    if (c.embeddingVersion === targetVersion) {
      alreadyMigrated.push(c);
      continue;
    }
    if (typeof c.text !== "string" || !c.text.trim()) {
      emptyTextSkipped.push(c);
      continue;
    }
    if (c.embeddingVersion && c.embeddingVersion !== targetVersion) {
      otherVersionSkipped.push(c);
      continue;
    }
    eligible.push({ ...c, _itemTitle: parent.title, _itemType: parent.type, _itemStatus: parent.status });
  }

  return {
    totalChunks: allChunks.length,
    eligible,
    alreadyMigrated,
    orphans,
    syntheticEmpty,
    emptyTextSkipped,
    ownerMismatchSkipped,
    otherVersionSkipped,
    itemMap,
  };
}

async function runRollback(backupPath: string) {
  if (!backupPath || !fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  const backup = JSON.parse(fs.readFileSync(backupPath, "utf8")) as BackupFile;
  if (!Array.isArray(backup.entries) || backup.entries.length === 0) {
    throw new Error("Backup file contains no entries.");
  }

  console.log(`=== ROLLBACK FROM BACKUP (${backup.entries.length} entries, db=${backup.database}) ===`);
  const session = await mongoose.startSession();
  try {
    let modified = 0;
    await session.withTransaction(async () => {
      for (const entry of backup.entries) {
        const setFields: Record<string, any> = {};
        const unsetFields: Record<string, any> = {};
        if (entry.hadEmbedding && Array.isArray(entry.embedding)) {
          setFields.embedding = entry.embedding;
        }
        if (entry.embeddingProvider !== undefined) setFields.embeddingProvider = entry.embeddingProvider;
        else unsetFields.embeddingProvider = "";
        if (entry.embeddingModel !== undefined) setFields.embeddingModel = entry.embeddingModel;
        else unsetFields.embeddingModel = "";
        if (entry.embeddingVersion !== undefined) setFields.embeddingVersion = entry.embeddingVersion;
        else unsetFields.embeddingVersion = "";

        const updateDoc: Record<string, any> = {};
        if (Object.keys(setFields).length > 0) updateDoc.$set = setFields;
        if (Object.keys(unsetFields).length > 0) updateDoc.$unset = unsetFields;

        // Guard: rollback MUST NOT overwrite newer document edits or newer embedding versions
        const res = await Chunk.updateOne(
          {
            _id: new mongoose.Types.ObjectId(entry._id),
            itemId: new mongoose.Types.ObjectId(entry.itemId),
            userId: entry.userId,
            text: entry.text,
            embeddingVersion: backup.targetVersion,
          },
          updateDoc,
          { session }
        );
        modified += res.modifiedCount;
      }
    });
    console.log(`ROLLBACK_COMPLETE: restored=${modified}/${backup.entries.length}`);
  } finally {
    await session.endSession();
  }
}

async function main() {
  const isApply = process.argv.includes("--apply");
  const isRollback = process.argv.includes("--rollback");
  const isDryRun = !isApply && !isRollback;

  if (isApply && isRollback) {
    throw new Error("Specify only one of --dry-run, --apply, or --rollback.");
  }

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI is not defined.");

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000, family: 4 });
  console.log(`CONNECTED_DB=${mongoose.connection.name}`);

  if (isRollback) {
    const backupFile = getArgValue("--backup-file");
    await runRollback(backupFile || "");
    await mongoose.disconnect();
    process.exit(0);
  }

  // Force local BGE provider for this migration
  process.env.EMBEDDING_PROVIDER = "local";
  const meta = getEmbeddingMetadata("local");
  const discovery = await discoverCandidates(meta.version);

  console.log("\n=== CHUNK INVENTORY SUMMARY ===");
  console.log(
    JSON.stringify(
      {
        mode: isDryRun ? "DRY_RUN (READ-ONLY)" : "APPLY (TRANSACTIONAL WRITE)",
        targetProvider: meta.provider,
        targetModel: meta.model,
        targetDtype: meta.dtype,
        targetVersion: meta.version,
        targetDims: meta.dimensions,
        totalChunks: discovery.totalChunks,
        alreadyTargetVersion: discovery.alreadyMigrated.length,
        eligibleLegacyChunks: discovery.eligible.length,
        orphanChunksUntouched: discovery.orphans.length,
        syntheticEmptyUntouched: discovery.syntheticEmpty.length,
        emptyTextSkipped: discovery.emptyTextSkipped.length,
        ownerMismatchSkipped: discovery.ownerMismatchSkipped.length,
        otherVersionSkipped: discovery.otherVersionSkipped.length,
      },
      null,
      2
    )
  );

  // Per-document breakdown
  const byDoc = new Map<string, { itemId: string; title: string; type: string; status: string; userBucket: string; count: number; totalChars: number; sims: number[] }>();
  for (const c of discovery.eligible) {
    const key = String(c.itemId);
    const entry = byDoc.get(key) || {
      itemId: key,
      title: c._itemTitle,
      type: c._itemType,
      status: c._itemStatus,
      userBucket: `${String(c.userId).slice(0, 10)}...`,
      count: 0,
      totalChars: 0,
      sims: [],
    };
    entry.count += 1;
    entry.totalChars += c.text.length;
    byDoc.set(key, entry);
  }

  if (discovery.eligible.length === 0) {
    console.log("\nNo eligible legacy chunks found. Nothing to migrate.");
    await mongoose.disconnect();
    process.exit(0);
  }

  // Load local model once and generate + validate ALL candidate vectors before any write
  const loadStart = Date.now();
  await loadLocalEmbeddingPipeline();
  const loadMs = Date.now() - loadStart;

  const updates: { chunk: any; newEmbedding: number[]; oldVsNewCos: number | null }[] = [];
  let invalidCount = 0;
  const genStart = Date.now();

  for (const c of discovery.eligible) {
    const rawVec = await generateEmbedding(c.text, {
      provider: "local",
      inputType: "document",
    });
    const validated = validateEmbeddingVector(rawVec, EMBEDDING_DIMENSIONS);
    if (validated.length !== EMBEDDING_DIMENSIONS) {
      invalidCount++;
      throw new Error(`Invalid vector length for chunk ${c._id}`);
    }

    let cos: number | null = null;
    if (Array.isArray(c.embedding) && c.embedding.length === EMBEDDING_DIMENSIONS) {
      cos = cosineSimilarity(c.embedding, validated);
      byDoc.get(String(c.itemId))?.sims.push(cos);
    }

    updates.push({ chunk: c, newEmbedding: validated, oldVsNewCos: cos });
  }
  const genMs = Date.now() - genStart;

  console.log("\n=== ELIGIBLE DOCUMENTS BREAKDOWN ===");
  for (const d of byDoc.values()) {
    const minCos = d.sims.length ? Math.min(...d.sims).toFixed(4) : "n/a";
    const avgCos = d.sims.length ? (d.sims.reduce((a, b) => a + b, 0) / d.sims.length).toFixed(4) : "n/a";
    const maxCos = d.sims.length ? Math.max(...d.sims).toFixed(4) : "n/a";
    console.log(
      JSON.stringify({
        itemId: d.itemId,
        title: d.title,
        type: d.type,
        status: d.status,
        userBucket: d.userBucket,
        chunkCount: d.count,
        totalTextChars: d.totalChars,
        oldVsNewCosine: { min: minCos, avg: avgCos, max: maxCos },
      })
    );
  }

  console.log("\n=== VALIDATION & TIMING ===");
  console.log(
    JSON.stringify(
      {
        vectorsGenerated: updates.length,
        vectorsValidated: updates.length - invalidCount,
        invalidVectors: invalidCount,
        modelLoadMs: loadMs,
        generationTotalMs: genMs,
        avgMsPerChunk: Number((genMs / updates.length).toFixed(1)),
        estimatedApplyWriteMs: updates.length * 15,
        fieldsToUpdate: ["embedding", "embeddingProvider", "embeddingModel", "embeddingVersion"],
        fieldsPreserved: ["_id", "itemId", "userId", "chunkIndex", "text", "createdAt"],
      },
      null,
      2
    )
  );

  // Separate report of untouched maintenance chunks
  console.log("\n=== UNTOUCHED CHUNKS (REPORTED FOR LATER MAINTENANCE) ===");
  console.log(`Orphan chunks (missing parent Item): ${discovery.orphans.length}`);
  console.log(`Synthetic empty test chunks (dims=0): ${discovery.syntheticEmpty.length}`);

  if (isDryRun) {
    console.log("\nDRY_RUN_COMPLETE: 0 database records modified.");
    await mongoose.disconnect();
    process.exit(0);
  }

  // ---- Pre-apply inventory assertions when --expect-db / --expect-count are supplied ----
  const expectDb = getArgValue("--expect-db");
  if (expectDb && mongoose.connection.name !== expectDb) {
    throw new Error(`Target DB mismatch: expected "${expectDb}", connected to "${mongoose.connection.name}"`);
  }
  const expectCountRaw = getArgValue("--expect-count");
  if (expectCountRaw) {
    const expectedCount = Number.parseInt(expectCountRaw, 10);
    if (discovery.eligible.length !== expectedCount) {
      throw new Error(`Eligible chunk count mismatch: expected ${expectedCount}, found ${discovery.eligible.length}`);
    }
  }
  const expectItemsRaw = getArgValue("--expect-items");
  if (expectItemsRaw) {
    const expectedSet = new Set(expectItemsRaw.split(",").map((s) => s.trim()).filter(Boolean));
    const actualSet = new Set(discovery.eligible.map((c) => String(c.itemId)));
    const matches =
      expectedSet.size === actualSet.size && [...actualSet].every((id) => expectedSet.has(id));
    if (!matches) {
      throw new Error(
        `Eligible item ID set mismatch! Expected [${[...expectedSet].join(",")}], found [${[...actualSet].join(",")}]`
      );
    }
  }

  // ---- APPLY MODE: Backup outside Git first + Windows ACL + readback verify, then transaction ----
  const defaultBackupPath = path.join(
    os.homedir(),
    ".aetheros-backups",
    `legacy-embeddings-backup-${Date.now()}.json`
  );
  const backupPath = path.resolve(getArgValue("--backup-file") || defaultBackupPath);
  if (isInsideRepo(backupPath)) {
    throw new Error(`Refusing to write backup inside Git repository: ${backupPath}`);
  }

  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  const backupPayload: BackupFile = {
    createdAt: new Date().toISOString(),
    database: mongoose.connection.name,
    targetVersion: meta.version,
    targetModel: meta.model,
    count: updates.length,
    entries: updates.map(({ chunk }) => ({
      _id: String(chunk._id),
      itemId: String(chunk.itemId),
      userId: String(chunk.userId),
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      hadEmbedding: Array.isArray(chunk.embedding) && chunk.embedding.length > 0,
      embedding: chunk.embedding,
      embeddingProvider: chunk.embeddingProvider,
      embeddingModel: chunk.embeddingModel,
      embeddingVersion: chunk.embeddingVersion,
    })),
  };
  fs.writeFileSync(backupPath, JSON.stringify(backupPayload), { encoding: "utf8", mode: 0o600 });
  const aclSummary = restrictWindowsBackupAcl(backupPath);

  // Read back and verify backup integrity before touching MongoDB
  const verifiedBackup = JSON.parse(fs.readFileSync(backupPath, "utf8")) as BackupFile;
  if (
    verifiedBackup.database !== mongoose.connection.name ||
    verifiedBackup.count !== updates.length ||
    !Array.isArray(verifiedBackup.entries) ||
    verifiedBackup.entries.length !== updates.length ||
    !verifiedBackup.entries.every(
      (e) =>
        Boolean(e._id && e.itemId && e.userId && typeof e.text === "string") &&
        Array.isArray(e.embedding) &&
        e.embedding.length === EMBEDDING_DIMENSIONS
    )
  ) {
    throw new Error("Backup verification failed after write; aborting migration before any DB updates.");
  }

  console.log(`\nBACKUP_WRITTEN_OUTSIDE_GIT=${backupPath}`);
  console.log(`BACKUP_VERIFIED_COUNT=${verifiedBackup.entries.length}`);
  console.log(`BACKUP_ACL=${aclSummary}`);

  const session = await mongoose.startSession();
  let modified = 0;
  let skippedConcurrent = 0;
  try {
    await session.withTransaction(async () => {
      for (const { chunk, newEmbedding } of updates) {
        // Exact original-state optimistic concurrency guard:
        // verifies _id, itemId, userId, exact text, exact original embedding, and exact original version state.
        const versionGuard =
          chunk.embeddingVersion === undefined
            ? { embeddingVersion: { $exists: false } }
            : { embeddingVersion: chunk.embeddingVersion };
        const res = await Chunk.updateOne(
          {
            _id: chunk._id,
            itemId: chunk.itemId,
            userId: chunk.userId,
            text: chunk.text,
            embedding: chunk.embedding,
            ...versionGuard,
          },
          {
            $set: {
              embedding: newEmbedding,
              embeddingProvider: meta.provider,
              embeddingModel: meta.model,
              embeddingVersion: meta.version,
            },
          },
          { session }
        );
        if (res.modifiedCount === 1) {
          modified++;
        } else {
          skippedConcurrent++;
        }
      }
    });
  } finally {
    await session.endSession();
  }

  console.log(
    `\nMIGRATION_COMPLETE: modified=${modified}, skippedConcurrentOrAlreadyUpdated=${skippedConcurrent}, total=${updates.length}`
  );
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("MIGRATION_ERR:", err?.name, err?.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
