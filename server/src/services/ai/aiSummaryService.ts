import { completeJson } from "./llmClient.js";

export interface SummaryAndTagsResult {
  summary: string;
  tags: string[];
}

/**
 * Calls centralized LLM Client to produce a 2-3 sentence executive summary and 3-5 tags for a document.
 */
export async function generateSummaryAndTags(
  text: string,
  title?: string
): Promise<SummaryAndTagsResult> {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[AISummaryService] GROQ_API_KEY not found, skipping summary generation.");
    return {
      summary: "Summary unavailable.",
      tags: ["General"],
    };
  }

  // Truncate text to ~4000 characters to keep prompt small and fast
  const sampleText = text.substring(0, 4000);

  const systemPrompt =
    "You are an expert document curator for an AI Knowledge Platform.\n" +
    "Your job is to read document text and respond strictly with valid JSON containing:\n" +
    '1. "summary": A concise 2-3 sentence executive summary of the document.\n' +
    '2. "tags": An array of 3-5 concise, single-word or short-phrase topic tags (e.g. ["Machine Learning", "System Architecture", "Python"]).\n' +
    "Return ONLY raw JSON, with no markdown codeblocks, prefix, or explanations.";

  const userPrompt = `Document Title: ${title || "Untitled"}\nDocument Content:\n${sampleText}`;

  try {
    const { data } = await completeJson<any>({
      task: "summary_generation",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      maxTokens: 500,
    });

    return {
      summary: data?.summary || "No summary generated.",
      tags: Array.isArray(data?.tags) && data.tags.length > 0 ? data.tags : ["General"],
    };
  } catch (error: any) {
    console.error("[AISummaryService] Failed to generate summary & tags:", error.message);
    return {
      summary: `Document ingested successfully (${sampleText.length} chars).`,
      tags: ["Document", "Knowledge"],
    };
  }
}
