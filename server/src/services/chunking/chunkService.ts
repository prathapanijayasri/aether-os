export interface ChunkItem {
  chunkIndex: number;
  text: string;
}

/**
 * Splits plain text into overlapping chunks using a sliding window.
 * Target: ~500 tokens.
 * We use 400 words as the chunk size (~500 tokens) with a 100 word overlap.
 * 
 * @param text The plain text to chunk.
 * @param wordsPerChunk The number of words per chunk (default 400).
 * @param overlapWords The number of overlapping words between adjacent chunks (default 100).
 */
export function chunkText(
  text: string,
  wordsPerChunk = 400,
  overlapWords = 100
): ChunkItem[] {
  const cleanedText = text.trim();
  if (!cleanedText) {
    return [];
  }

  // Split text by whitespace into words
  const words = cleanedText.split(/\s+/);
  const chunks: ChunkItem[] = [];
  let chunkIndex = 0;
  let start = 0;

  // Edge case: if total words is less than wordsPerChunk, just return a single chunk
  if (words.length <= wordsPerChunk) {
    return [{ chunkIndex: 0, text: cleanedText }];
  }

  while (start < words.length) {
    const end = Math.min(start + wordsPerChunk, words.length);
    const chunkWords = words.slice(start, end);
    
    chunks.push({
      chunkIndex,
      text: chunkWords.join(" "),
    });
    
    chunkIndex++;

    // Stop if we have reached the end of the document
    if (end === words.length) {
      break;
    }

    // Slide window forward
    start += (wordsPerChunk - overlapWords);
  }

  return chunks;
}
