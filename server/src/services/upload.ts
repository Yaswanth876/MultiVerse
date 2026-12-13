import { open, unlink } from "node:fs/promises";
import { z } from "zod";
import { joinRoomSchema } from "@shared/events";
import { Room } from "../models/Room";
import { logger } from "../logger";
import type { RoomServer } from "../sockets/roomSocket";
import { RoomNotFoundError } from "./rooms";

export class InvalidUploadError extends Error {
  constructor() {
    super("Upload one MP4 file in the video field");
  }
}

export class NotHostError extends Error {
  constructor() {
    super("Only the host can upload a video");
  }
}

export async function requireHost(roomId: string, clientId: string | undefined): Promise<void> {
  if (!joinRoomSchema.shape.clientId.safeParse(clientId).success) throw new NotHostError();
  const room = await Room.findOne({ roomId }).select("hostId").lean();
  if (!room) throw new RoomNotFoundError();
  if (room.hostId !== clientId) throw new NotHostError();
}

export function isMp4Brand(brand: string): boolean {
  return /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/i.test(brand);
}

// Inspect the container without loading media data into memory.
async function checkMp4(path: string): Promise<void> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(16);
    let hasMovie = false;
    let hasMedia = false;
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(header, 0, header.length, offset);
      if (bytesRead < 8) throw new InvalidUploadError();
      const type = header.toString("latin1", 4, 8);
      const length = header.readUInt32BE();
      const headerSize = length === 1 ? 16 : 8;
      if (bytesRead < headerSize) throw new InvalidUploadError();
      const boxSize = length === 1 ? Number(header.readBigUInt64BE(8)) : length || size - offset;
      if (boxSize < headerSize || offset + boxSize > size) throw new InvalidUploadError();
      if (offset === 0) {
        const brand = header.toString("latin1", 8, 12);
        if (type !== "ftyp" || boxSize < 16 || !isMp4Brand(brand)) {
          throw new InvalidUploadError();
        }
      }
      if (type === "moov" && boxSize > headerSize) hasMovie = true;
      if (type === "mdat" && boxSize > headerSize) hasMedia = true;
      if (hasMovie && hasMedia) return;
      offset += boxSize;
    }
    throw new InvalidUploadError();
  } finally {
    await file.close();
  }
}

async function discard(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    logger.error("Could not remove unused upload");
  }
}

const emptyBody = z.strictObject({});
const resetPlayback = { isPlaying: false, currentTime: 0 };
let lastVideoVersion = 0;

export function announceVideo(io: RoomServer, roomId: string): void {
  const serverTime = Date.now();
  // Even uploads completed in the same millisecond must invalidate the player URL.
  lastVideoVersion = Math.max(serverTime, lastVideoVersion + 1);
  io.to(roomId).emit("video-updated", { hasVideo: true, version: lastVideoVersion });

  // Each socket keeps its own role in the otherwise identical reset snapshot.
  const state = { ...resetPlayback, hasVideo: true, serverTime };
  for (const id of io.sockets.adapter.rooms.get(roomId) ?? []) {
    const socket = io.sockets.sockets.get(id);
    const member = socket?.data.member;
    if (socket && member?.roomId === roomId) {
      socket.emit("room-state", { ...state, isHost: member.isHost });
    }
  }
}

export async function saveVideo(
  roomId: string,
  clientId: string,
  body: unknown,
  path?: string,
  io?: RoomServer,
): Promise<void> {
  if (!path) throw new InvalidUploadError();
  let previousPath: string | null | undefined;
  try {
    emptyBody.parse(body);
    await checkMp4(path);
    const previous = await Room.findOneAndUpdate(
      { roomId, hostId: clientId },
      {
        $set: {
          videoPath: path,
          videoMimeType: "video/mp4",
          playback: { ...resetPlayback, updatedAt: Date.now() },
        },
      },
      { returnDocument: "before" },
    ).lean();
    if (!previous) throw new RoomNotFoundError();
    previousPath = previous.videoPath;
  } catch (error) {
    await discard(path);
    throw error;
  }
  if (io) announceVideo(io, roomId);
  if (previousPath) await discard(previousPath);
}
