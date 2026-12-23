import axios from "axios";

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Performs a web search fallback via DuckDuckGo API or HTML parsing fallback.
 */
export async function performWebSearch(query: string, limit: number = 3): Promise<WebSearchResult[]> {
  if (!query || !query.trim()) return [];

  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await axios.get(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      timeout: 8000,
    });

    const html = response.data as string;
    const results: WebSearchResult[] = [];

    // Parse simple HTML results using regex matches
    const regex = /<a class="result__url" href="([^"]+)".*?>\s*(.*?)\s*<\/a>[\s\S]*?<a class="result__snippet".*?>\s*(.*?)\s*<\/a>/gi;
    let match;

    while ((match = regex.exec(html)) !== null && results.length < limit) {
      const rawUrl = match[1];
      const title = match[2].replace(/<[^>]+>/g, "").trim();
      const snippet = match[3].replace(/<[^>]+>/g, "").trim();

      if (title && snippet) {
        results.push({ title, url: rawUrl, snippet });
      }
    }

    // Fallback if parsing returned empty
    if (results.length === 0) {
      return [
        {
          title: `Web Search: ${query}`,
          url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
          snippet: `Live search results for "${query}".`,
        },
      ];
    }

    return results;
  } catch (err: any) {
    console.warn("[WebSearchService] Search fallback notice:", err.message);
    return [
      {
        title: `Web Query: ${query}`,
        url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        snippet: `Search result fallback for query "${query}".`,
      },
    ];
  }
}
