import { isAbsolute, relative, sep } from "node:path";
import type { Config } from "../configSchema";
import { logger } from "../logger";
import { Room, type RoomDoc } from "../models/Room";
import { UploadConflictError, withUploadLock } from "../services/multipartUpload";
import { LocalStorageProvider } from "../storage/LocalStorageProvider";
import type { StorageProvider } from "../storage/StorageProvider";

const DAY_MS = 24 * 60 * 60 * 1000;
const INTERVAL_MS = 30 * 60 * 1000;

type Settings = Pick<Config, "ROOM_TTL_DAYS" | "STORAGE_DRIVER" | "UPLOAD_DIR">;
type Storage = Pick<StorageProvider, "abortMultipartUpload" | "deleteObject">;
type Video = Pick<RoomDoc, "roomId" | "videoKey" | "videoPath">;
type Pending = NonNullable<RoomDoc["pendingUpload"]>;

export interface CleanupCounts {
  roomsDeleted: number;
  videosRemoved: number;
  uploadsCleared: number;
  skipped: number;
  failed: number;
}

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

async function removeRoomVideos(room: Video, settings: Settings, storage: Storage, local: Storage): Promise<number> {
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

async function clearUpload(roomId: string, pending: Pending, storage: Storage): Promise<boolean> {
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

export async function runCleanup(settings: Settings, storage: Storage): Promise<CleanupCounts> {
  const now = Date.now();
  const roomCutoff = new Date(now - settings.ROOM_TTL_DAYS * DAY_MS);
  const uploadCutoff = new Date(now - DAY_MS);
  const counts = { roomsDeleted: 0, videosRemoved: 0, uploadsCleared: 0, skipped: 0, failed: 0 };
  const local = settings.STORAGE_DRIVER === "local" ? storage : new LocalStorageProvider(settings.UPLOAD_DIR);
  const candidates = Room.find({
    $or: [{ createdAt: { $lt: roomCutoff } }, { "pendingUpload.createdAt": { $lt: uploadCutoff } }],
  }).select("roomId").lean().cursor();

  for await (const candidate of candidates) {
    try {
      await withUploadLock(candidate.roomId, async () => {
        // A cursor may have buffered this room before a host completed or replaced its upload.
        const room = await Room.findById(candidate._id)
          .select("roomId createdAt videoPath videoKey pendingUpload").lean();
        if (!room) return;
        const expired = room.createdAt instanceof Date && room.createdAt < roomCutoff;
        const pending = room.pendingUpload;
        if (pending && (expired || pending.createdAt < uploadCutoff)) {
          if (!await clearUpload(room.roomId, pending, storage)) {
            counts.skipped++;
            return;
          }
          counts.uploadsCleared++;
        }
        if (!expired) return;

        counts.videosRemoved += await removeRoomVideos(room, settings, storage, local);
        // Retain the document if another upload changed a storage reference during deletion.
        const result = await Room.deleteOne({
          _id: room._id, createdAt: room.createdAt, pendingUpload: null,
          videoPath: room.videoPath ?? null, videoKey: room.videoKey ?? null,
        });
        if (result.deletedCount) counts.roomsDeleted++;
        else counts.skipped++;
      });
    } catch (error) {
      if (error instanceof UploadConflictError) counts.skipped++;
      else counts.failed++;
    }
  }
  return counts;
}

export function startCleanup(run: () => Promise<CleanupCounts>): () => Promise<void> {
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = run()
      .then(counts => logger.info(counts, "Room cleanup"))
      .catch(() => logger.error("Room cleanup failed. The next interval will retry."))
      .finally(() => { running = undefined; });
  }, INTERVAL_MS);

  return async () => {
    clearInterval(timer);
    await running;
  };
}
