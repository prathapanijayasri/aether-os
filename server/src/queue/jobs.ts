import { Job } from "bullmq";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import { getExtractor } from "../services/extraction/extractorRegistry.js";
import { chunkText } from "../services/chunking/chunkService.js";
import {
  generateEmbedding,
  getEmbeddingMetadata,
  getEmbeddingProvider,
} from "../services/ai/embeddingService.js";
import { generateSummaryAndTags } from "../services/ai/aiSummaryService.js";
import { logActivity } from "../services/activityLogger.js";

export const processDocumentJob = async (job: Job) => {
  const { itemId, userId } = job.data as { itemId: string; userId: string };
  console.log(`[Worker] Processing item: ${itemId} for user: ${userId}`);

  const item = await Item.findById(itemId);
  if (!item) {
    throw new Error(`Item ${itemId} not found in database`);
  }

  // Update status to processing
  item.status = "processing";
  await item.save();
  console.log(`[Worker] Item status updated to processing: ${itemId}`);

  try {
    // 1. Resolve extractor via strategy registry and extract text
    const extractor = getExtractor(item.type);
    const extractedText = await extractor.extract(item);
    console.log(`[Worker] Extracted ${extractedText.length} characters of text for item: ${itemId}`);

    // 2. Perform text chunking
    const chunks = chunkText(extractedText);
    console.log(`[Worker] Created ${chunks.length} chunks for item: ${itemId}`);

    // 3. Generate embeddings for chunks (concurrency = 1 for local CPU ONNX to limit peak RAM/CPU)
    const embeddingMeta = getEmbeddingMetadata();
    const activeProvider = getEmbeddingProvider();
    const embeddings: number[][] = [];
    const BATCH_SIZE = activeProvider === "local" ? 1 : 4;
    for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
      const batch = chunks.slice(i, i + BATCH_SIZE);
      const batchEmbeddings = await Promise.all(
        batch.map((chunk) => generateEmbedding(chunk.text, { inputType: "document" }))
      );
      embeddings.push(...batchEmbeddings);
    }
    console.log(`[Worker] Generated ${embeddings.length} embeddings (${embeddingMeta.version}) for item: ${itemId}`);

    // 4. Clear any existing chunks for this item and user to ensure idempotency on retry
    await Chunk.deleteMany({ itemId: item._id, userId });

    // 5. Bulk insert chunks and their embeddings to MongoDB (keep inserted _ids for KG provenance)
    let insertedChunks: any[] = [];
    if (chunks.length > 0) {
      const chunkDocuments = chunks.map((chunk, index) => ({
        itemId: item._id,
        userId: userId,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        embedding: embeddings[index],
        embeddingProvider: embeddingMeta.provider,
        embeddingModel: embeddingMeta.model,
        embeddingVersion: embeddingMeta.version,
      }));
      insertedChunks = await Chunk.insertMany(chunkDocuments);
      console.log(`[Worker] Successfully stored ${chunks.length} chunks in MongoDB`);
    }

    // Invalidate any stale tenant/document retrieval cache entries for this updated item
    try {
      const { scopedQueryCache } = await import("../services/agent/performance/performanceTelemetry.js");
      scopedQueryCache.invalidateItem(userId, item._id.toString());
    } catch {
      // Cache invalidation is best-effort
    }

    // 6. Generate AI Summary and Auto-tags
    const summaryAndTags = await generateSummaryAndTags(extractedText, item.title);
    item.summary = summaryAndTags.summary;
    item.tags = summaryAndTags.tags;

    // 7. Update status to ready and clear any previous error message
    item.status = "ready";
    item.errorMessage = undefined;
    await item.save();
    console.log(`[Worker] Item status updated to ready with summary & tags: ${itemId}`);

    // 8. Auto-generate study sets (flashcards & quiz) in background (idempotent on retry)
    try {
      const [{ generateFlashcards, generateQuiz }, { default: FlashcardSet }, { default: Quiz }] = await Promise.all([
        import("../services/ai/aiStudyService.js"),
        import("../models/flashcard.model.js"),
        import("../models/quiz.model.js"),
      ]);
      const [existingFlashcards, existingQuiz] = await Promise.all([
        FlashcardSet.exists({ itemId: item._id, userId }),
        Quiz.exists({ itemId: item._id, userId }),
      ]);
      const tasks: Promise<any>[] = [];
      if (!existingFlashcards) tasks.push(generateFlashcards(itemId, userId));
      if (!existingQuiz) tasks.push(generateQuiz(itemId, userId));
      if (tasks.length > 0) {
        await Promise.all(tasks);
        console.log(`[Worker] Automated study sets generated for item: ${itemId}`);
      } else {
        console.log(`[Worker] Automated study sets already exist for item: ${itemId}`);
      }
    } catch (studyErr: any) {
      console.warn(`[Worker] Auto study generation notice: ${studyErr?.name || "StudyGenerationError"}`);
    }

    // 8.5. Extract and persist Knowledge Graph entities and relations with valid chunkId provenance (non-blocking)
    try {
      const { extractGraphFromText } = await import("../services/knowledgeGraph/graphExtractionService.js");
      const { persistGraphData } = await import("../services/knowledgeGraph/graphPersistenceService.js");
      const extraction = await extractGraphFromText(extractedText, item.title);
      if (extraction.entities.length > 0 || extraction.relations.length > 0) {
        // Resolve a genuinely matching persisted chunkId for snippet provenance.
        // Never fabricate a citation using an unrelated first chunk.
        const firstSnippet =
          extraction.relations.find((r) => r.evidenceSnippet)?.evidenceSnippet ||
          extraction.entities[0]?.name ||
          "";
        const needle = firstSnippet.trim().toLowerCase().slice(0, 60);
        const matchedChunk =
          needle && needle.length >= 3
            ? insertedChunks.find(
                (c: any) => typeof c.text === "string" && c.text.toLowerCase().includes(needle)
              )
            : undefined;
        const provenanceChunkId = matchedChunk?._id ? matchedChunk._id.toString() : undefined;

        await persistGraphData({
          userId,
          itemId,
          chunkId: provenanceChunkId,
          extraction,
          textSnippet: matchedChunk?.text
            ? matchedChunk.text.slice(0, 300)
            : firstSnippet
              ? firstSnippet.slice(0, 300)
              : undefined,
        });
        console.log(
          `[Worker] Knowledge Graph extracted ${extraction.entities.length} entities and ${extraction.relations.length} relations for item: ${itemId}`
        );
      }
    } catch (graphErr: any) {
      console.warn(`[Worker] Knowledge Graph extraction notice: ${graphErr?.name || "GraphError"}`);
    }

    // 9. Log activity
    await logActivity(
      userId,
      "document_processed",
      `Ingested and analyzed document: "${item.title}"`,
      item._id as string,
      { chunksCount: chunks.length, tags: item.tags }
    );

    return { success: true, itemId, chunksCount: chunks.length };
  } catch (error: any) {
    console.error(`[Worker] Processing failed for item ${itemId}:`, error);
    // Update status to failed and store the error message
    item.status = "failed";
    item.errorMessage = error?.message || "Document processing failed. Please retry.";
    await item.save();
    throw error;
  }
};
