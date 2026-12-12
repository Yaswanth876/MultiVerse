import { randomUUID } from "node:crypto";
import type { CreateRoomResponse, RoomDTO } from "@shared/types";
import { Room } from "../models/Room";

export class RoomNotFoundError extends Error {
  constructor() {
    super("Room not found");
  }
}

export async function createRoom(origin: string, clientId?: string): Promise<CreateRoomResponse> {
  const roomId = randomUUID();
  const hostId = clientId ?? randomUUID();
  const link = new URL(`/room/${roomId}`, origin).href;
  await Room.create({ roomId, hostId });
  return { roomId, hostId, link };
}

export async function getRoom(roomId: string): Promise<RoomDTO> {
  const room = await Room.findOne({ roomId }).lean();
  if (!room) throw new RoomNotFoundError();

  return {
    roomId: room.roomId,
    hasVideo: Boolean(room.videoPath),
    videoMimeType: room.videoMimeType ?? null,
    playback: room.playback ?? {
      isPlaying: false,
      currentTime: 0,
      updatedAt: room.createdAt.getTime(),
    },
  };
}
