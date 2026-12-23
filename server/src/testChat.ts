import mongoose from "mongoose";
import dotenv from "dotenv";
import { answerUserQuestion } from "./services/ai/chatService.js";
import { generateEmbedding } from "./services/ai/embeddingService.js";

dotenv.config();

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  console.error("MONGODB_URI is not defined in .env");
  process.exit(1);
}

const TEST_USER_ID = "user_3Gl1NaWX9DmaiEk782JGsIQZcg4";
const TEST_QUESTION = "Why shouldn't Kafka be used for low latency communication?";

async function runTestChat() {
  try {
    console.log("==========================================");
    console.log("         DAY 6 RAG CHAT TEST              ");
    console.log("==========================================");
    console.log("Connecting to MongoDB...");
    let connected = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await mongoose.connect(MONGODB_URI!, {
          family: 4,
          serverSelectionTimeoutMS: 10000,
          connectTimeoutMS: 10000,
        });
        connected = true;
        break;
      } catch (err: any) {
        if (attempt === 3) throw err;
        console.warn(`[MongoDB Retry ${attempt}/3] Retrying connection due to transient error: ${err.message}`);
        await new Promise((res) => setTimeout(res, 1000 * attempt));
      }
    }
    if (connected) {
      console.log("Connected successfully.\n");
    }

    // 1. Log Query
    console.log(`[1] Query: "${TEST_QUESTION}"`);

    // 2. Log Embedding length
    const queryEmbedding = await generateEmbedding(TEST_QUESTION);
    console.log(`[2] Embedding length: ${queryEmbedding.length}`);

    // 3. Execute RAG Answer Pipeline
    const result = await answerUserQuestion(TEST_QUESTION, TEST_USER_ID);

    // 4. Log Number of retrieved chunks
    console.log(`[3] Number of retrieved chunks: ${result.retrievedCount ?? result.sources.length}`);

    // 5. Log Similarity scores
    console.log(`[4] Similarity scores:`, result.scores ?? result.sources.map(s => s.score));

    // 6. Log Final prompt length
    if (result.promptLength) {
      console.log(`[5] Final prompt length: ${result.promptLength} characters`);
    }

    console.log("\n--- Retrieved Source Chunks ---");
    result.sources.forEach((src, idx) => {
      console.log(`\nSource ${idx + 1} (Score: ${src.score}, ItemId: ${src.itemId}):`);
      console.log(`Text preview: ${src.text.substring(0, 150)}...`);
    });

    // 7. Log Gemini response
    console.log("\n==========================================");
    console.log("              GROQ RESPONSE               ");
    console.log("==========================================");
    console.log(result.answer);
    console.log("==========================================\n");

  } catch (error: any) {
    console.error("\n[Error] TestChat failed with error:", error.message || error);
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
    process.exit(0);
  }
}

runTestChat();
