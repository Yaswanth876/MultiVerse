import { createReadStream } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import { logger } from "../logger";
import { Room, roomHasVideo } from "../models/Room";
import type { StorageProvider } from "../storage/StorageProvider";
import { parseRange } from "./range";
import { RoomNotFoundError } from "./rooms";

export interface R2Playback {
  storage: StorageProvider;
  signedUrlTtlSeconds: number;
}

export class VideoNotFoundError extends Error {
  constructor() {
    super("Video not found");
  }
}

async function openLocalVideo(videoPath: string): Promise<FileHandle> {
  try {
    return await open(videoPath, "r");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new VideoNotFoundError();
    }
    throw error;
  }
}

export async function streamVideo(
  roomId: string,
  header: string | undefined,
  res: Response,
  playback?: R2Playback,
): Promise<void> {
  const room = await Room.findOne({ roomId }).select("videoKey videoPath").lean();
  if (!room) throw new RoomNotFoundError();

  const driver = playback ? "r2" : "local";
  const hasKey = Boolean(room.videoKey);
  logger.info({ roomId, driver, hasKey }, "Video playback requested");

  if (!roomHasVideo(room)) throw new VideoNotFoundError();

  if (playback) {
    if (!room.videoKey) throw new VideoNotFoundError();
    const url = await playback.storage.getPlaybackUrl(room.videoKey, playback.signedUrlTtlSeconds);
    res.set("Cache-Control", "no-store").redirect(302, url);
    return;
  }

  if (!room.videoPath) throw new VideoNotFoundError();
  const file = await openLocalVideo(room.videoPath);
  try {
    const { size } = await file.stat();
    const range = header === undefined ? null : parseRange(header, size);
    res.set("Accept-Ranges", "bytes");
    if (header !== undefined && !range) {
      res.status(416).set("Content-Range", `bytes */${size}`).end();
      return;
    }

    res.type("video/mp4");
    if (range) {
      res.status(206).set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    }
    res.set("Content-Length", String(range ? range.end - range.start + 1 : size));
    if (res.req.method === "HEAD") {
      res.end();
      return;
    }
    // Use the same descriptor for stat and streaming, even if a new upload replaces the file.
    const stream = createReadStream("", { fd: file, ...range });
    await pipeline(stream, res);
  } finally {
    await file.close();
  }
}
