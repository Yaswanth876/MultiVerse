import { isAbsolute, relative, sep } from "node:path";
import type { Config } from "../configSchema";
import { logger } from "../logger";
import { Room, type RoomDoc } from "../models/Room";
import type { RoomServer } from "../sockets/roomSocket";
import { LocalStorageProvider } from "../storage/LocalStorageProvider";
import type { StorageProvider } from "../storage/StorageProvider";
import { withUploadLock } from "./multipartUpload";
import { Presence } from "./presence";
import { RoomNotFoundError } from "./rooms";

export type PartySettings = Pick<Config, "STORAGE_DRIVER" | "UPLOAD_DIR">;
export type Storage = Pick<StorageProvider, "abortMultipartUpload" | "deleteObject">;
type Video = Pick<RoomDoc, "roomId" | "videoKey" | "videoPath">;
type Pending = NonNullable<RoomDoc["pendingUpload"]>;

function missing(error: unknown, expected: "NoSuchKey" | "NoSuchUpload"): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : undefined;
  const name = "name" in error ? error.name : undefined;
  if (code === "NoSuchBucket" || name === "NoSuchBucket") return false;
  return code === "ENOENT" || code === expected || name === expected || name === "NotFound" ||
    code === "NotFound" || ("statusCode" in error && error.statusCode === 404);
}

async function removeVideo(storage: Storage, key: string): Promise<void> {
  try {
    await storage.deleteObject(key);
  } catch (error) {
    if (!missing(error, "NoSuchKey")) throw error;
  }
}

function localKey(root: string, path: string): string {
  const key = relative(root, path);
  if (!key || isAbsolute(key) || key === ".." || key.startsWith(`..${sep}`)) {
    throw new Error("Video path is outside the upload directory");
  }
  return key.split(sep).join("/");
}

async function removeRoomVideos(room: Video, settings: PartySettings, storage: Storage, local: Storage): Promise<number> {
  const { videoKey, videoPath } = room;
  let removed = 0;
  if (videoKey) {
    // A local process cannot confirm deletion of an R2 upload after a driver switch.
    if (settings.STORAGE_DRIVER === "local" && videoKey.startsWith(`rooms/${room.roomId}/`)) {
      throw new Error("R2 storage is unavailable");
    }
    await removeVideo(storage, videoKey);
    removed++;
  }
  if (videoPath) {
    const key = localKey(settings.UPLOAD_DIR, videoPath);
    if (storage !== local || key !== videoKey) {
      await removeVideo(local, key);
      removed++;
    }
  }
  return removed;
}

export async function clearUpload(roomId: string, pending: Pending, storage: Storage): Promise<boolean> {
  const { uploadId, key } = pending;
  try {
    await storage.abortMultipartUpload(key, uploadId);
  } catch (error) {
    if (!missing(error, "NoSuchUpload")) throw error;
  }
  const result = await Room.updateOne(
    { roomId, "pendingUpload.uploadId": uploadId, "pendingUpload.key": key },
    { $set: { pendingUpload: null } },
  );
  return result.matchedCount === 1;
}

type DeletionRoom = Video & Pick<RoomDoc, "createdAt" | "pendingUpload">;

export async function deleteRoomWithVideo(
  room: DeletionRoom, settings: PartySettings, storage: Storage,
): Promise<{ deleted: boolean; failed: boolean; uploadsCleared: number; videosRemoved: number }> {
  const result = { deleted: false, failed: false, uploadsCleared: 0, videosRemoved: 0 };
  const { roomId, pendingUpload } = room;
  if (pendingUpload) {
    try {
      if (!await clearUpload(roomId, pendingUpload, storage)) return result;
      result.uploadsCleared++;
    } catch {
      logger.error({ roomId }, "Could not abort pending upload during room deletion");
      result.failed = true;
    }
  }

  try {
    const local = settings.STORAGE_DRIVER === "local" ? storage : new LocalStorageProvider(settings.UPLOAD_DIR);
    result.videosRemoved = await removeRoomVideos(room, settings, storage, local);
  } catch {
    logger.error({ roomId }, "Could not delete room video");
    result.failed = true;
  }
  // A replacement that arrived during storage I/O needs its own deletion attempt.
  const removed = await Room.deleteOne({
    roomId, createdAt: room.createdAt,
    pendingUpload: result.uploadsCleared ? null : pendingUpload ?? null,
    videoPath: room.videoPath ?? null, videoKey: room.videoKey ?? null,
  });
  result.deleted = removed.deletedCount === 1;
  return result;
}

export class PartyHostError extends Error {}

export class PartyService {
  readonly presence: Presence;
  private readonly ending = new Map<string, Promise<void>>();

  constructor(
    private readonly io: RoomServer,
    private readonly settings: PartySettings,
    private readonly storage: Storage,
  ) {
    this.presence = new Presence(io);
  }

  checkOpen(roomId: string): void {
    if (this.ending.has(roomId)) throw new RoomNotFoundError();
  }

  async end(member?: { roomId: string; clientId: string; isHost: boolean }): Promise<void> {
    if (!member?.isHost) throw new PartyHostError();
    const { roomId, clientId } = member;
    const current = this.ending.get(roomId);
    if (current) return current;
    const operation = withUploadLock(roomId, async () => {
      let room = await Room.findOne({ roomId }).lean();
      if (!room) return;
      if (room.hostId !== clientId) throw new PartyHostError();
      this.io.to(roomId).emit("party-ended", { reason: "host-ended" });
      this.presence.clear(roomId);
      while (room) {
        const result = await deleteRoomWithVideo(room, this.settings, this.storage);
        if (result.deleted) break;
        room = await Room.findOne({ roomId, hostId: clientId }).lean();
      }
      this.io.in(roomId).disconnectSockets(true);
    }, "wait").finally(() => this.ending.delete(roomId));
    this.ending.set(roomId, operation);
    return operation;
  }

  async shutdown(): Promise<void> {
    this.presence.clear();
    await Promise.allSettled(this.ending.values());
  }
}
