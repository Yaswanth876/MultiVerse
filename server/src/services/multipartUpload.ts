import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { z } from "zod";
import { Room, type RoomDoc } from "../models/Room";
import { logger } from "../logger";
import type { RoomServer } from "../sockets/roomSocket";
import type { StorageProvider } from "../storage/StorageProvider";
import { announceVideo, isMp4Brand } from "./upload";

const PART_SIZE = 16 * 1024 ** 2;
const MAX_PARTS = 10_000;
const initBody = z.strictObject({
  fileName: z.string().min(1).refine(name => extname(name).toLowerCase() === ".mp4"),
  fileSize: z.number().int().positive(),
  contentType: z.literal("video/mp4"),
});
const uploadId = z.string().trim().min(1);
const partNumber = z.number().int().min(1).max(MAX_PARTS);
const partBody = z.strictObject({ uploadId, partNumber });
const completeBody = z.strictObject({
  uploadId,
  parts: z.array(z.strictObject({
    partNumber, etag: z.string().trim().min(1).max(256),
  })).min(1).max(MAX_PARTS),
});
const abortBody = z.strictObject({ uploadId });

type Pending = NonNullable<RoomDoc["pendingUpload"]>;
interface InitResult {
  uploadId: string;
  key: string;
  partSize: number;
  partCount: number;
}

export class UploadLimitError extends Error {}
export class UploadConflictError extends Error {
  constructor() {
    super("An upload is already in progress for this room");
  }
}
export class MultipartValidationError extends Error {}

function hasFileTypeBox(header: Buffer, size: number): boolean {
  if (header.length < 16 || header.toString("latin1", 4, 8) !== "ftyp") return false;
  const length = header.readUInt32BE(0);
  const brandOffset = length === 1 ? 16 : 8;
  const boxSize = length === 1 ? Number(header.readBigUInt64BE(8)) : length;
  return header.length >= brandOffset + 8 && boxSize >= brandOffset + 8 &&
    boxSize <= size && boxSize % 4 === 0 &&
    isMp4Brand(header.toString("latin1", brandOffset, brandOffset + 4));
}

// Cleanup and host requests must not finalize the same upload concurrently.
const finishing = new Map<string, Promise<void>>();

export async function withUploadLock(
  roomId: string, action: () => Promise<void>, conflict: "reject" | "wait" = "reject",
): Promise<void> {
  const previous = finishing.get(roomId);
  if (previous && conflict === "reject") throw new UploadConflictError();

  // Reserve the next turn immediately so new uploads cannot overtake a host ending the party.
  const operation = (previous ?? Promise.resolve()).then(action);
  const released = operation.catch(() => {});
  finishing.set(roomId, released);
  try {
    await operation;
  } finally {
    if (finishing.get(roomId) === released) finishing.delete(roomId);
  }
}

export class MultipartUploadService {
  constructor(
    private readonly storage: StorageProvider,
    private readonly maxUploadMb: number,
    private readonly io?: RoomServer,
  ) {}

  async init(roomId: string, body: unknown): Promise<InitResult> {
    const { fileSize, contentType } = initBody.parse(body);
    const partCount = Math.ceil(fileSize / PART_SIZE);
    if (fileSize > this.maxUploadMb * 1024 ** 2 || partCount > MAX_PARTS) throw new UploadLimitError();
    if (await Room.exists({ roomId, pendingUpload: { $ne: null } })) throw new UploadConflictError();

    const key = `rooms/${roomId}/${randomUUID()}.mp4`;
    const uploadId = await this.storage.createMultipartUpload(key, contentType);
    try {
      const result = await Room.updateOne({ roomId, pendingUpload: null }, {
        $set: { pendingUpload: { uploadId, key, size: fileSize, createdAt: new Date() } },
      });
      if (!result.matchedCount) throw new UploadConflictError();
    } catch (error) {
      await this.storage.abortMultipartUpload(key, uploadId).catch(() => {
        logger.error("Could not abort unregistered multipart upload");
      });
      throw error;
    }
    return { uploadId, key, partSize: PART_SIZE, partCount };
  }

  private async pending(roomId: string, id: string): Promise<Pending> {
    const room = await Room.findOne({ roomId, "pendingUpload.uploadId": id }).select("pendingUpload").lean();
    if (!room?.pendingUpload) throw new MultipartValidationError("Unknown upload ID");
    return room.pendingUpload;
  }

  async partUrl(roomId: string, body: unknown): Promise<{ url: string }> {
    const { uploadId, partNumber } = partBody.parse(body);
    const { key, size } = await this.pending(roomId, uploadId);
    if (partNumber > Math.ceil(size / PART_SIZE)) {
      throw new MultipartValidationError("Part number exceeds the upload size");
    }
    return { url: await this.storage.getUploadPartUrl(key, uploadId, partNumber) };
  }

  private async finish(roomId: string, id: string, action: (upload: Pending) => Promise<void>): Promise<void> {
    await withUploadLock(roomId, async () => action(await this.pending(roomId, id)));
  }

  async abort(roomId: string, body: unknown): Promise<void> {
    const { uploadId } = abortBody.parse(body);
    await this.finish(roomId, uploadId, async ({ key }) => {
      await this.storage.abortMultipartUpload(key, uploadId);
      await Room.updateOne({ roomId, "pendingUpload.uploadId": uploadId }, { $set: { pendingUpload: null } });
    });
  }

  private async verify({ key, size }: Pending): Promise<void> {
    const metadata = await this.storage.headObject(key);
    if (metadata.size !== size) throw new MultipartValidationError("Uploaded size does not match");
    const header = await this.storage.readRange(key, 0, Math.min(4096, size) - 1);
    if (!hasFileTypeBox(header, size)) throw new MultipartValidationError("Invalid MP4 file type box");
  }

  private async discard(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch {
      logger.error("Could not delete unused video object");
    }
  }

  async complete(roomId: string, body: unknown): Promise<void> {
    const { uploadId, parts } = completeBody.parse(body);
    await this.finish(roomId, uploadId, async upload => {
      const { key, size } = upload;
      parts.sort((a, b) => a.partNumber - b.partNumber);
      if (parts.length !== Math.ceil(size / PART_SIZE) || parts.some((part, i) => part.partNumber !== i + 1)) {
        throw new MultipartValidationError("Expected every part exactly once");
      }

      await this.storage.completeMultipartUpload(key, uploadId, parts);
      const filter = { roomId, "pendingUpload.uploadId": uploadId, "pendingUpload.key": key };
      try {
        await this.verify(upload);
      } catch (error) {
        // The provider has consumed the upload ID. A failed verification needs a fresh upload.
        await this.discard(key);
        await Room.updateOne(filter, { $set: { pendingUpload: null } });
        throw error;
      }

      const previous = await Room.findOneAndUpdate(filter, {
        $set: {
          pendingUpload: null, videoKey: key, videoSize: size, videoMimeType: "video/mp4", videoPath: null,
          playback: { isPlaying: false, currentTime: 0, updatedAt: Date.now() },
        },
      }, { returnDocument: "before" }).select("videoKey").lean();
      if (!previous) {
        await this.discard(key);
        throw new UploadConflictError();
      }
      if (previous.videoKey && previous.videoKey !== key) await this.discard(previous.videoKey);
      if (this.io) announceVideo(this.io, roomId);
    });
  }
}
