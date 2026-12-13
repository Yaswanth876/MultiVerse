import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client, UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Config } from "../configSchema";
import {
  rangeLength, readBounded, StorageError, type ObjectMetadata, type StorageProvider, type UploadedPart,
} from "./StorageProvider";

type R2Settings = Pick<Extract<Config, { STORAGE_DRIVER: "r2" }>,
  "R2_ACCOUNT_ID" | "R2_ACCESS_KEY_ID" | "R2_SECRET_ACCESS_KEY" | "R2_BUCKET" | "SIGNED_URL_TTL_SECONDS">;

function checkPartNumber(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 10000) {
    throw new RangeError("Expected a part number between 1 and 10000");
  }
}

function checkExpiry(seconds: number): number {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 604800) {
    throw new RangeError("A signed URL must expire in 1 to 604800 seconds");
  }
  return seconds;
}

export class R2StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly uploadTtl: number;

  constructor(settings: R2Settings) {
    this.bucket = settings.R2_BUCKET;
    this.uploadTtl = checkExpiry(Math.min(settings.SIGNED_URL_TTL_SECONDS, 15 * 60));
    this.client = new S3Client({
      endpoint: `https://${settings.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      region: "auto",
      forcePathStyle: true,
      credentials: {
        accessKeyId: settings.R2_ACCESS_KEY_ID,
        secretAccessKey: settings.R2_SECRET_ACCESS_KEY,
      },
      // The browser supplies the part bytes after signing, so no empty-body checksum.
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
  }

  async createMultipartUpload(key: string, contentType: string): Promise<string> {
    const result = await this.client.send(new CreateMultipartUploadCommand({
      Bucket: this.bucket, Key: key, ContentType: contentType,
    }));
    if (!result.UploadId) throw new StorageError("R2 did not return an upload ID");
    return result.UploadId;
  }

  async getUploadPartUrl(key: string, uploadId: string, partNumber: number): Promise<string> {
    checkPartNumber(partNumber);
    const command = new UploadPartCommand({
      Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber,
    });
    return getSignedUrl(this.client, command, { expiresIn: this.uploadTtl });
  }

  async completeMultipartUpload(key: string, uploadId: string, parts: readonly UploadedPart[]): Promise<void> {
    if (!parts.length || parts.length > 10000) throw new RangeError("Invalid multipart part count");
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const completed = ordered.map(({ partNumber, etag }, index) => {
      checkPartNumber(partNumber);
      if (!etag.trim() || ordered[index - 1]?.partNumber === partNumber) {
        throw new StorageError("Expected unique parts with nonempty ETags");
      }
      return { PartNumber: partNumber, ETag: etag };
    });
    await this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: completed },
    }));
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.client.send(new AbortMultipartUploadCommand({
      Bucket: this.bucket, Key: key, UploadId: uploadId,
    }));
  }

  async getPlaybackUrl(key: string, ttlSeconds: number): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.client, command, { expiresIn: checkExpiry(ttlSeconds) });
  }

  async headObject(key: string): Promise<ObjectMetadata> {
    const { ContentLength, ContentType } = await this.client.send(new HeadObjectCommand({
      Bucket: this.bucket, Key: key,
    }));
    if (ContentLength === undefined || !Number.isSafeInteger(ContentLength) || ContentLength < 0) {
      throw new StorageError("R2 did not return a valid object size");
    }
    return { size: ContentLength, contentType: ContentType ?? "application/octet-stream" };
  }

  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    const limit = rangeLength(start, end);
    const { Body } = await this.client.send(new GetObjectCommand({
      Bucket: this.bucket, Key: key, Range: `bytes=${start}-${end}`,
    }));
    if (!(Body instanceof Readable)) throw new StorageError("Missing R2 response stream");
    return readBounded(Body, limit);
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
