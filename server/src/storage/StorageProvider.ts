import type { Readable } from "node:stream";

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface ObjectMetadata {
  size: number;
  contentType: string;
}

export interface StorageProvider {
  createMultipartUpload(key: string, contentType: string): Promise<string>;
  getUploadPartUrl(key: string, uploadId: string, partNumber: number): Promise<string>;
  completeMultipartUpload(key: string, uploadId: string, parts: readonly UploadedPart[]): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
  getPlaybackUrl(key: string, ttlSeconds: number): Promise<string>;
  headObject(key: string): Promise<ObjectMetadata>;
  /** Inclusive offsets for small metadata probes. Playback uses a stream or URL. */
  readRange(key: string, start: number, end: number): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

export class StorageError extends Error {}

export const MAX_RANGE_BYTES = 1024 * 1024;

export function rangeLength(start: number, end: number): number {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end < start || end - start >= MAX_RANGE_BYTES) {
    throw new RangeError("Expected an inclusive byte range of at most 1 MiB");
  }
  return end - start + 1;
}

export async function readBounded(stream: Readable, limit: number): Promise<Buffer> {
  // Enforce the limit while consuming the response even if a backend ignores Range.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array) || chunk.length > limit - size) {
      throw new StorageError("Unexpected data in byte range");
    }
    size += chunk.length;
    chunks.push(chunk);
  }
  if (!size) throw new RangeError("Range starts beyond the object");
  return Buffer.concat(chunks, size);
}
