import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import type { Readable } from "stream";
const R2_ACCOUNT_ID_REGEX = /^[a-fA-F0-9]{32}$/;
const PLACEHOLDER_CREDENTIAL_REGEX = /^(x+|your[-_].*|replace[-_].*|placeholder.*|account[-_]?id.*|change[-_]?me.*)$/i;
const R2_OPERATION_TIMEOUT_MS = Number.parseInt(process.env.R2_TIMEOUT_MS || "10000", 10) || 10000;

function isPlaceholderOrEmpty(value?: string): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_CREDENTIAL_REGEX.test(trimmed) || trimmed.includes("xxx");
}

export function hasR2Credentials(): boolean {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();

  if (isPlaceholderOrEmpty(accountId) || isPlaceholderOrEmpty(accessKeyId) || isPlaceholderOrEmpty(secretAccessKey)) {
    return false;
  }
  return R2_ACCOUNT_ID_REGEX.test(accountId!);
}

export const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME ?? "pkos-files";
export const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL ?? null;

/**
 * S3Client configured to point at Cloudflare R2 if credentials are provided.
 */
export function getR2Client(): S3Client | null {
  if (!hasR2Credentials()) return null;
  return new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID!.trim()}.r2.cloudflarestorage.com`,
    maxAttempts: 2,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!.trim(),
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!.trim(),
    },
  });
}

export const r2Client = getR2Client();

export type StorageProviderName = "r2" | "gridfs" | "local";

export function getStorageProvider(): StorageProviderName {
  const configured = process.env.STORAGE_PROVIDER?.trim().toLowerCase();
  if (configured === "gridfs") return "gridfs";
  if (configured === "r2") return "r2";
  if (configured === "local") return "local";
  if (hasR2Credentials()) return "r2";
  return process.env.NODE_ENV === "production" ? "gridfs" : "local";
}

/**
 * Validates persistent storage configuration for production readiness.
 * Supports Cloudflare R2 (`r2`) or MongoDB GridFS (`gridfs`) in production.
 * Fails closed if production tries to use ephemeral local disk or unconfigured R2.
 */
export function validateStorageConfig(): { ready: boolean; mode: StorageProviderName; error?: string } {
  const provider = getStorageProvider();
  const configuredR2 = hasR2Credentials();

  if (process.env.NODE_ENV === "production") {
    if (provider === "gridfs") {
      return { ready: true, mode: "gridfs" };
    }
    if (provider === "r2" && configuredR2) {
      return { ready: true, mode: "r2" };
    }
    return {
      ready: false,
      mode: "local",
      error:
        "Production requires persistent storage: set STORAGE_PROVIDER=gridfs or configure valid Cloudflare R2 credentials.",
    };
  }

  return {
    ready: true,
    mode: provider === "r2" && !configuredR2 ? "local" : provider,
  };
}

/**
 * Uploads a file buffer directly to Cloudflare R2 bucket.
 */
export async function uploadToR2(
  key: string,
  body: Buffer | Uint8Array,
  contentType = "application/pdf"
): Promise<{ key: string; bucket: string }> {
  const client = getR2Client();
  if (!client) {
    throw new Error("R2 storage client is not configured");
  }

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    Body: body,
    ContentType: contentType,
  });

  await client.send(command, { abortSignal: AbortSignal.timeout(R2_OPERATION_TIMEOUT_MS) });
  return { key, bucket: R2_BUCKET_NAME };
}

/**
 * Retrieves a file from Cloudflare R2 as a Buffer.
 */
export async function getBufferFromR2(key: string): Promise<Buffer> {
  const client = getR2Client();
  if (!client) {
    throw new Error("R2 storage client is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
  });

  const response = await client.send(command, { abortSignal: AbortSignal.timeout(R2_OPERATION_TIMEOUT_MS) });
  if (!response.Body) {
    throw new Error(`Empty body returned from R2 for key: ${key}`);
  }

  const byteArray = await response.Body.transformToByteArray();
  return Buffer.from(byteArray);
}

/**
 * Retrieves a file stream from Cloudflare R2 for streaming HTTP responses.
 */
export async function getStreamFromR2(
  key: string
): Promise<{ stream: Readable; contentType?: string; contentLength?: number }> {
  const client = getR2Client();
  if (!client) {
    throw new Error("R2 storage client is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
  });

  const response = await client.send(command, { abortSignal: AbortSignal.timeout(R2_OPERATION_TIMEOUT_MS) });
  if (!response.Body) {
    throw new Error(`Empty body returned from R2 for key: ${key}`);
  }

  return {
    stream: response.Body as Readable,
    contentType: response.ContentType,
    contentLength: response.ContentLength,
  };
}

/**
 * Deletes an object from Cloudflare R2 bucket.
 */
export async function deleteFromR2(key: string): Promise<void> {
  const client = getR2Client();
  if (!client) {
    return;
  }

  const command = new DeleteObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
  });

  await client.send(command, { abortSignal: AbortSignal.timeout(R2_OPERATION_TIMEOUT_MS) });
}
