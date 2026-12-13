import type { Config } from "../configSchema";
import { logger } from "../logger";
import { Room } from "../models/Room";
import { UploadConflictError, withUploadLock } from "../services/multipartUpload";
import { clearUpload, deleteRoomWithVideo, type Storage } from "../services/party";

const DAY_MS = 24 * 60 * 60 * 1000;
const INTERVAL_MS = 30 * 60 * 1000;

type Settings = Pick<Config, "ROOM_TTL_DAYS" | "STORAGE_DRIVER" | "UPLOAD_DIR">;

export interface CleanupCounts {
  roomsDeleted: number;
  videosRemoved: number;
  uploadsCleared: number;
  skipped: number;
  failed: number;
}

export async function runCleanup(settings: Settings, storage: Storage): Promise<CleanupCounts> {
  const now = Date.now();
  const roomCutoff = new Date(now - settings.ROOM_TTL_DAYS * DAY_MS);
  const uploadCutoff = new Date(now - DAY_MS);
  const counts = { roomsDeleted: 0, videosRemoved: 0, uploadsCleared: 0, skipped: 0, failed: 0 };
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
        if (!expired) {
          if (pending && pending.createdAt < uploadCutoff) {
            if (await clearUpload(room.roomId, pending, storage)) counts.uploadsCleared++;
            else counts.skipped++;
          }
          return;
        }

        const result = await deleteRoomWithVideo(room, settings, storage);
        counts.videosRemoved += result.videosRemoved;
        counts.uploadsCleared += result.uploadsCleared;
        if (result.failed) counts.failed++;
        if (result.deleted) counts.roomsDeleted++;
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
