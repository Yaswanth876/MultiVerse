import { createReadStream } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import { Room } from "../models/Room";
import { parseRange } from "./range";
import { RoomNotFoundError } from "./rooms";

export class VideoNotFoundError extends Error {
  constructor() {
    super("Video not found");
  }
}

async function openVideo(roomId: string): Promise<FileHandle> {
  const room = await Room.findOne({ roomId }).select("videoPath").lean();
  if (!room) throw new RoomNotFoundError();
  if (!room.videoPath) throw new VideoNotFoundError();
  try {
    return await open(room.videoPath, "r");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new VideoNotFoundError();
    }
    throw error;
  }
}

export async function streamVideo(roomId: string, header: string | undefined, res: Response): Promise<void> {
  const file = await openVideo(roomId);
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
