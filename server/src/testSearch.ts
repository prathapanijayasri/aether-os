import mongoose from "mongoose";
import dotenv from "dotenv";
import { searchUserKnowledge } from "./services/search/embeddingSearchService.js";

dotenv.config();

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  console.error("MONGODB_URI is not defined in .env");
  process.exit(1);
}

// For testing purposes, we use a fake or specific test userId.
// Since the prompt asks to use a test userId, we'll use a placeholder.
// IMPORTANT: If no chunks exist for this userId, no results will be returned.
const TEST_USER_ID = "user_3Gl1NaWX9DmaiEk782JGsIQZcg4";
const TEST_QUERY = "event driven architecture";

async function runTest() {
  try {
    console.log("Connecting to MongoDB...");
    await mongoose.connect(MONGODB_URI!);
    console.log("Connected successfully.");

    console.log(`\nExecuting vector search...`);
    console.log(`Query: "${TEST_QUERY}"`);
    console.log(`User ID: "${TEST_USER_ID}"\n`);

    const results = await searchUserKnowledge(TEST_QUERY, TEST_USER_ID, 5);

    console.log("Search completed.\n");

    if (results.length === 0) {
      console.log("No results found. (This is expected if the vector index is not created or no chunks exist for this user).");
    } else {
      results.forEach((result, index) => {
        console.log(`Result ${index + 1}:`);
        console.log(`Score: ${result.score}`);
        console.log(`ItemId: ${result.itemId}`);
        console.log(`Text: ${result.text}\n`);
      });
    }

  } catch (error) {
    console.error("Test failed with error:", error);
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
    process.exit(0);
  }
}

runTest();
