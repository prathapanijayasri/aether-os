import "dotenv/config";
import { HUGGING_FACE_EMBEDDING_MODEL } from "./config/huggingface.js";
import { generateEmbedding } from "./services/ai/embeddingService.js";

async function run() {
  const testText = "Artificial intelligence is transforming software development";
  console.log(`Generating embedding for: "${testText}"`);

  const embedding = await generateEmbedding(testText);

  console.log("\nEmbedding generated successfully.");
  console.log(`   Model: ${HUGGING_FACE_EMBEDDING_MODEL}`);
  console.log(`   Vector dimensions: ${embedding.length}`);
  console.log(`   First 5 values: [${embedding.slice(0, 5).map((value) => value.toFixed(6)).join(", ")}]`);
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("Embedding test failed:", message);
  process.exit(1);
});
