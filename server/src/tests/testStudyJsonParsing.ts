import assert from "node:assert";
import {
  parseAndValidateFlashcards,
  parseAndValidateQuiz,
} from "../utils/jsonParser.js";

console.log("==========================================");
console.log("  TEST: AI Study JSON Extraction & Parser ");
console.log("==========================================");

let testsPassed = 0;
let testsFailed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    testsPassed++;
  } catch (err: any) {
    console.error(`  ✗ ${name}`);
    console.error(`    Error: ${err.message}`);
    testsFailed++;
  }
}

// 1. Valid plain JSON flashcards
runTest("Flashcards - Valid plain JSON", () => {
  const input = JSON.stringify({
    title: "Test Flashcards",
    cards: [
      { front: "What is Kafka?", back: "A distributed streaming platform.", hint: "Streaming" },
      { front: "What is Raft?", back: "A consensus algorithm." },
    ],
  });
  const result = parseAndValidateFlashcards(input);
  assert.strictEqual(result.title, "Test Flashcards");
  assert.strictEqual(result.cards.length, 2);
  assert.strictEqual(result.cards[0].front, "What is Kafka?");
  assert.strictEqual(result.cards[0].hint, "Streaming");
  assert.strictEqual(result.cards[1].hint, undefined);
});

// 2. Fenced JSON with ```json ... ``` and leading/trailing whitespace
runTest("Flashcards - Fenced JSON with ```json and preamble", () => {
  const input = `
Here are the generated flashcards based on the document:
\`\`\`json
{
  "title": "Fenced Cards",
  "cards": [
    { "front": "Concept A", "back": "Definition A" }
  ]
}
\`\`\`
Hope this helps your study!
  `;
  const result = parseAndValidateFlashcards(input);
  assert.strictEqual(result.title, "Fenced Cards");
  assert.strictEqual(result.cards.length, 1);
  assert.strictEqual(result.cards[0].front, "Concept A");
});

// 3. Fenced JSON with ``` ... ``` (no language tag)
runTest("Flashcards - Fenced JSON with plain ```", () => {
  const input = `\`\`\`
{
  "cards": [
    { "front": "Concept B", "back": "Definition B" }
  ]
}
\`\`\``;
  const result = parseAndValidateFlashcards(input, "Default Title");
  assert.strictEqual(result.title, "Default Title");
  assert.strictEqual(result.cards.length, 1);
});

// 4. Invalid JSON syntax throws descriptive error
runTest("Flashcards - Rejects invalid syntax safely", () => {
  const input = `{ title: "broken", cards: [ { front: "missing quotes } ] }`;
  assert.throws(
    () => parseAndValidateFlashcards(input),
    /Failed to parse AI JSON response/
  );
});

// 5. Missing required fields in Flashcards (e.g. empty cards or missing front/back)
runTest("Flashcards - Rejects missing required cards array", () => {
  const input = JSON.stringify({ title: "No Cards" });
  assert.throws(
    () => parseAndValidateFlashcards(input),
    /Flashcards response must contain a non-empty 'cards' array/
  );
});

runTest("Flashcards - Rejects cards missing front or back", () => {
  const input = JSON.stringify({
    title: "Bad Cards",
    cards: [{ front: "", back: "" }, { hint: "only hint" }],
  });
  assert.throws(
    () => parseAndValidateFlashcards(input),
    /No valid flashcards found/
  );
});

// 6. Valid Quiz - Plain JSON
runTest("Quiz - Valid plain JSON", () => {
  const input = JSON.stringify({
    title: "System Architecture Quiz",
    questions: [
      {
        id: "q1",
        question: "Which component handles message durability?",
        options: ["Commit Log", "Memory Cache", "Garbage Collector", "DNS"],
        correctAnswer: 0,
        explanation: "The commit log persists records to disk.",
      },
      {
        id: "q2",
        question: "What does RRF stand for?",
        options: ["Random Return Filter", "Reciprocal Rank Fusion"],
        correctAnswer: 1,
        explanation: "RRF is used in hybrid search.",
      },
    ],
  });
  const result = parseAndValidateQuiz(input);
  assert.strictEqual(result.title, "System Architecture Quiz");
  assert.strictEqual(result.questions.length, 2);
  assert.strictEqual(result.questions[0].correctAnswer, 0);
  assert.strictEqual(result.questions[1].options.length, 2);
});

// 7. Quiz - Fenced with markdown and fallback for invalid correctAnswer index
runTest("Quiz - Fenced JSON and handles out-of-range correctAnswer", () => {
  const input = `\`\`\`json
{
  "questions": [
    {
      "question": "What is 2+2?",
      "options": ["3", "4", "5"],
      "correctAnswer": 99,
      "explanation": "Math basics."
    }
  ]
}
\`\`\``;
  const result = parseAndValidateQuiz(input, "Math Quiz");
  assert.strictEqual(result.title, "Math Quiz");
  assert.strictEqual(result.questions.length, 1);
  // Out of range index should be safely set to 0
  assert.strictEqual(result.questions[0].correctAnswer, 0);
});

// 8. Quiz - Rejects missing questions
runTest("Quiz - Rejects missing questions array", () => {
  const input = JSON.stringify({ title: "Empty Quiz", questions: [] });
  assert.throws(
    () => parseAndValidateQuiz(input),
    /Quiz response must contain a non-empty 'questions' array/
  );
});

// 9. Quiz - Rejects questions with fewer than 2 options
runTest("Quiz - Rejects questions with fewer than 2 options", () => {
  const input = JSON.stringify({
    questions: [
      { question: "One option question", options: ["Single Option"] },
    ],
  });
  assert.throws(
    () => parseAndValidateQuiz(input),
    /No valid quiz questions found/
  );
});

console.log("\n------------------------------------------");
console.log(`Results: ${testsPassed} passed, ${testsFailed} failed.`);
console.log("==========================================\n");

if (testsFailed > 0) {
  process.exit(1);
}
