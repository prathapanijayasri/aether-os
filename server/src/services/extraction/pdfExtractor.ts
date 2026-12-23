import fs from "fs/promises";
import path from "path";
import { PDFParse } from "pdf-parse";
import { hasR2Credentials, getBufferFromR2 } from "../../config/r2.js";
import { isGridFsKey, getBufferFromGridFs } from "../../config/gridfs.js";
import { hasPdfMagicBytes, isPathWithinDirectory } from "../../utils/fileSecurity.js";

const UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");

/**
 * Extracts plain text from a PDF stored in GridFS, Cloudflare R2, or local dev disk.
 */
export async function extractPdfText(storageKey: string, userId?: string): Promise<string> {
  const absolutePath = path.resolve(process.cwd(), storageKey);
  
  let parser: PDFParse | null = null;
  try {
    let dataBuffer: Buffer;
    if (isGridFsKey(storageKey)) {
      dataBuffer = await getBufferFromGridFs(storageKey, userId);
    } else if (hasR2Credentials()) {
      try {
        dataBuffer = await getBufferFromR2(storageKey);
      } catch {
        if (process.env.NODE_ENV === "production") {
          throw new Error("PDF unavailable in cloud storage.");
        }
        if (!isPathWithinDirectory(absolutePath, UPLOAD_ROOT)) {
          throw new Error("Invalid PDF storage path.");
        }
        dataBuffer = await fs.readFile(absolutePath);
      }
    } else {
      if (process.env.NODE_ENV === "production") {
        throw new Error("Persistent storage is required in production.");
      }
      if (!isPathWithinDirectory(absolutePath, UPLOAD_ROOT)) {
        throw new Error("Invalid PDF storage path.");
      }
      dataBuffer = await fs.readFile(absolutePath);
    }
    if (!dataBuffer || dataBuffer.length === 0) {
      throw new Error("Uploaded PDF file is empty (0 bytes).");
    }
    if (!hasPdfMagicBytes(dataBuffer)) {
      throw new Error("Invalid PDF file signature.");
    }

    parser = new PDFParse({ data: dataBuffer });
    const result = await parser.getText();
    
    if (!result || !result.text || result.text.trim().length === 0) {
      throw new Error("No selectable text could be extracted. The PDF may be a scanned image, encrypted, or empty.");
    }
    
    return result.text.trim();
  } catch (error: any) {
    if (
      error.message?.includes("No selectable text") ||
      error.message?.includes("PDF file is empty") ||
      error.message?.includes("Invalid PDF")
    ) {
      throw error;
    }
    throw new Error(`PDF extraction failed: ${error?.name || "ExtractionError"}`);
  } finally {
    if (parser && typeof (parser as any).destroy === "function") {
      await (parser as any).destroy().catch(() => {});
    }
  }
}
