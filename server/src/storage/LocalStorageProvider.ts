import { createReadStream } from "node:fs";
import { realpath, stat, unlink } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { Room } from "../models/Room";
import {
  rangeLength, readBounded, StorageError, type ObjectMetadata, type StorageProvider, type UploadedPart,
} from "./StorageProvider";

export class UnsupportedMultipartError extends StorageError {
  constructor() {
    super("Local storage uses the existing single-file upload route");
  }
}

export class LocalStorageProvider implements StorageProvider {
  private readonly root: string;

  constructor(uploadDir: string) {
    this.root = resolve(uploadDir);
  }

  private async filePath(key: string): Promise<string> {
    if (/[\\:\0]/.test(key) || key.split("/").some(part => !part || part === "." || part === "..")) {
      throw new StorageError("Invalid local storage key");
    }
    const path = resolve(this.root, key);
    const [root, target] = await Promise.all([realpath(this.root), realpath(path)]);
    // Reject symlinks and directory junctions, including links in parent components.
    if (relative(resolve(root, key), target) !== "" || !(await stat(target)).isFile()) {
      throw new StorageError("Expected a regular file inside the upload directory");
    }
    return path;
  }

  async createMultipartUpload(_key: string, _contentType: string): Promise<string> {
    throw new UnsupportedMultipartError();
  }

  async getUploadPartUrl(_key: string, _uploadId: string, _partNumber: number): Promise<string> {
    throw new UnsupportedMultipartError();
  }

  async completeMultipartUpload(_key: string, _uploadId: string, _parts: readonly UploadedPart[]): Promise<void> {
    throw new UnsupportedMultipartError();
  }

  async abortMultipartUpload(_key: string, _uploadId: string): Promise<void> {
    throw new UnsupportedMultipartError();
  }

  async getPlaybackUrl(key: string, _ttlSeconds: number): Promise<string> {
    // The existing local route is room-scoped and does not use expiring URLs.
    const videoPath = await this.filePath(key);
    const room = await Room.findOne({ videoPath }).select("roomId").lean();
    if (!room) throw new StorageError("No room serves this local file");
    return `/api/rooms/${encodeURIComponent(room.roomId)}/video`;
  }

  async headObject(key: string): Promise<ObjectMetadata> {
    const path = await this.filePath(key);
    const { size } = await stat(path);
    const contentType = extname(path).toLowerCase() === ".mp4" ? "video/mp4" : "application/octet-stream";
    return { size, contentType };
  }

  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    const limit = rangeLength(start, end);
    const path = await this.filePath(key);
    return readBounded(createReadStream(path, { start, end }), limit);
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await unlink(await this.filePath(key));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }
  }
}
