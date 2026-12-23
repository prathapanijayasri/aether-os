import { YoutubeTranscript } from "youtube-transcript";

const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
]);
const MAX_TRANSCRIPT_BYTES = 500 * 1024; // 500 KB

/**
 * Validates that a URL is a legitimate public YouTube URL without credentials.
 */
export function validateYoutubeUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error("Invalid YouTube URL format.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Invalid YouTube URL protocol.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL credentials are not allowed.");
  }
  if (!ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("URL must point to YouTube.");
  }
  return parsed.toString();
}

/**
 * Extracts and concatenates the transcript of a YouTube video.
 * @param url The YouTube video URL.
 */
export async function extractYoutubeTranscript(url: string): Promise<string> {
  const safeUrl = validateYoutubeUrl(url);
  try {
    const transcriptItems = await YoutubeTranscript.fetchTranscript(safeUrl);
    if (!transcriptItems || transcriptItems.length === 0) {
      throw new Error("No transcript items retrieved for this video");
    }

    const joined = transcriptItems
      .map((item) => item.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (!joined) {
      throw new Error("No transcript text retrieved for this video");
    }

    if (Buffer.byteLength(joined, "utf8") > MAX_TRANSCRIPT_BYTES) {
      return joined.slice(0, MAX_TRANSCRIPT_BYTES);
    }

    return joined;
  } catch (error: any) {
    throw new Error(`YouTube transcript extraction failed: ${error?.name || "TranscriptError"}`);
  }
}
