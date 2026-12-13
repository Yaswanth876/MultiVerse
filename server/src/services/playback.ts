import type { JoinRoomPayload, RoomStatePayload } from "@shared/events";
import { computeCurrentTime } from "@shared/types";
import { Room } from "../models/Room";
import { RoomNotFoundError } from "./rooms";

export type PlaybackEvent = "player-play" | "player-pause" | "player-seek";

export async function roomState({ roomId, clientId }: JoinRoomPayload): Promise<RoomStatePayload> {
  const room = await Room.findOne({ roomId }).lean();
  if (!room) throw new RoomNotFoundError();
  const serverTime = Date.now();
  return {
    serverTime,
    isHost: room.hostId === clientId,
    hasVideo: Boolean(room.videoKey || room.videoPath),
    isPlaying: room.playback?.isPlaying ?? false,
    currentTime: room.playback ? computeCurrentTime(room.playback, serverTime) : 0,
  };
}

export async function updatePlayback(
  { roomId, clientId }: JoinRoomPayload,
  event: PlaybackEvent,
  currentTime: number,
): Promise<void> {
  const result = await Room.updateOne({ roomId, hostId: clientId }, {
    $set: {
      "playback.currentTime": currentTime,
      "playback.updatedAt": Date.now(),
      ...(event === "player-seek" ? {} : { "playback.isPlaying": event === "player-play" }),
    },
  });
  if (!result.matchedCount) throw new RoomNotFoundError();
}
