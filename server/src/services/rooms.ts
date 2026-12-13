import { randomUUID } from "node:crypto";
import type { CreateRoomResponse, RoomDTO } from "@shared/types";
import { Room } from "../models/Room";
import { defaultRoomLimits } from "../configSchema";

export class RoomNotFoundError extends Error {
  constructor() {
    super("Room not found");
  }
}

export type RoomLimits = Readonly<typeof defaultRoomLimits>;

export class RoomLimitError extends Error {}

// The app runs on one instance. Serialize the counts and insert so parallel requests
// cannot all claim the last available room.
let creationQueue = Promise.resolve();

export function createRoom(
  origin: string, clientId?: string, limits: RoomLimits = defaultRoomLimits,
): Promise<CreateRoomResponse> {
  const creation = creationQueue.then(async () => {
    const hostId = clientId ?? randomUUID();
    const createdAt = { $gte: new Date(Date.now() - limits.ROOM_TTL_DAYS * 86_400_000) };
    const [total, owned] = await Promise.all([
      Room.countDocuments({ createdAt }).limit(limits.MAX_ACTIVE_ROOMS),
      Room.countDocuments({ createdAt, hostId }).limit(limits.MAX_ROOMS_PER_CLIENT),
    ]);
    if (owned >= limits.MAX_ROOMS_PER_CLIENT) throw new RoomLimitError("Active room limit reached for this host");
    if (total >= limits.MAX_ACTIVE_ROOMS) throw new RoomLimitError("Active room capacity reached");

    const roomId = randomUUID();
    const link = new URL(`/room/${roomId}`, origin).href;
    await Room.create({ roomId, hostId });
    return { roomId, hostId, link };
  });
  creationQueue = creation.then(() => undefined, () => undefined);
  return creation;
}

export async function getRoom(roomId: string): Promise<RoomDTO> {
  const room = await Room.findOne({ roomId }).lean();
  if (!room) throw new RoomNotFoundError();

  return {
    roomId: room.roomId,
    hasVideo: Boolean(room.videoKey || room.videoPath),
    videoMimeType: room.videoMimeType ?? null,
    playback: room.playback ?? {
      isPlaying: false,
      currentTime: 0,
      updatedAt: room.createdAt.getTime(),
    },
  };
}
