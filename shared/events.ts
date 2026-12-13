import { z } from "zod";

// ---- Client -> Server payload schemas ----
export const joinRoomSchema = z.object({
  roomId: z.string().min(1),
  clientId: z.string().uuid(),
  nickname: z.string().optional(),
});

export const updateNicknameSchema = z.object({ nickname: z.string() });
export const endPartySchema = z.tuple([]);

export const playerTimeSchema = z.object({
  currentTime: z.number().finite().nonnegative(),
});

export type JoinRoomPayload = z.infer<typeof joinRoomSchema>;
export type PlayerTimePayload = z.infer<typeof playerTimeSchema>;

// ---- Server -> Client payloads ----
export const videoUpdatedSchema = z.object({
  hasVideo: z.boolean(),
  version: z.number().int().nonnegative(),
});

export type VideoUpdatedPayload = z.infer<typeof videoUpdatedSchema>;

export interface RoomStatePayload {
  isPlaying: boolean;
  currentTime: number; // already computed for "now" on the server
  serverTime: number;  // ms epoch when computed
  isHost: boolean;
  hasVideo: boolean;
}

export interface Viewer {
  viewerId: string;
  nickname: string;
  isHost: boolean;
}

export interface ViewersPayload {
  viewers: Viewer[];
}

export interface ViewerCountPayload {
  count: number;
}

export interface ErrorPayload {
  code: "ROOM_NOT_FOUND" | "NOT_HOST" | "INVALID_PAYLOAD";
  message: string;
}

// ---- Event maps (use with typed Socket.io generics) ----
export interface ClientToServerEvents {
  "update-nickname": (payload: z.infer<typeof updateNicknameSchema>) => void;
  "end-party": () => void;
  "join-room": (payload: JoinRoomPayload) => void;
  "player-play": (payload: PlayerTimePayload) => void;
  "player-pause": (payload: PlayerTimePayload) => void;
  "player-seek": (payload: PlayerTimePayload) => void;
  "player-sync": (payload: PlayerTimePayload) => void; // host heartbeat for drift
}

export interface ServerToClientEvents {
  "viewers": (payload: ViewersPayload) => void;
  "party-ended": (payload: { reason: "host-ended" }) => void;
  "room-state": (payload: RoomStatePayload) => void;
  "video-updated": (payload: VideoUpdatedPayload) => void;
  "player-play": (payload: PlayerTimePayload) => void;
  "player-pause": (payload: PlayerTimePayload) => void;
  "player-seek": (payload: PlayerTimePayload) => void;
  "player-sync": (payload: PlayerTimePayload) => void;
  "viewer-count": (payload: ViewerCountPayload) => void;
  "room-error": (payload: ErrorPayload) => void;
}
