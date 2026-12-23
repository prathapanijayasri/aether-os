import { open } from "fs/promises";
import path from "path";

const PDF_MAGIC_BYTES = Buffer.from("%PDF-", "ascii");

/**
 * Checks whether a Buffer starts with the PDF file signature (`%PDF-`).
 */
export function hasPdfMagicBytes(buffer: Buffer | Uint8Array): boolean {
  if (!buffer || buffer.length < PDF_MAGIC_BYTES.length) {
    return false;
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  return buf.subarray(0, PDF_MAGIC_BYTES.length).equals(PDF_MAGIC_BYTES);
}

/**
 * Verifies the PDF magic bytes at offset 0 of a file on disk without loading
 * the entire file into memory.
 */
export async function verifyPdfFileSignature(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const header = Buffer.alloc(8);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < PDF_MAGIC_BYTES.length) {
      return false;
    }
    return hasPdfMagicBytes(header.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/**
 * Produces a safe, traversal-free PDF filename capped in length.
 */
export function sanitizePdfFilename(originalName: string): string {
  const base = path.basename(String(originalName || "document.pdf"));
  // Strip control characters and replace unsafe characters
  let clean = base.replace(/[\x00-\x1f\x7f]/g, "").replace(/[^a-zA-Z0-9._-]/g, "_");
  // Prevent hidden files or leading dots
  clean = clean.replace(/^\.+/, "");
  if (!clean) clean = "document.pdf";
  if (!clean.toLowerCase().endsWith(".pdf")) {
    clean = `${clean}.pdf`;
  }
  if (clean.length > 120) {
    const stem = clean.slice(0, -4).slice(0, 116);
    clean = `${stem}.pdf`;
  }
  return clean;
}

/**
 * Verifies that `targetPath` strictly resides inside `baseDir` (prevents path traversal).
 */
export function isPathWithinDirectory(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const normalizedBase = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  return resolvedTarget.startsWith(normalizedBase);
}
