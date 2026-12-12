import { Server } from "socket.io";
import {
  joinRoomSchema, playerTimeSchema,
  type ClientToServerEvents, type ServerToClientEvents, type JoinRoomPayload,
} from "@shared/events";
import { roomState, updatePlayback, type PlaybackEvent } from "../services/playback";
import { RoomNotFoundError } from "../services/rooms";

interface RoomSocketData {
  member?: JoinRoomPayload & { isHost: boolean };
}

export type RoomServer = Server<ClientToServerEvents, ServerToClientEvents, {}, RoomSocketData>;

export function createRoomSocket(origin: string): RoomServer {
  const io: RoomServer = new Server({ cors: { origin } });

  function announceCount(roomId: string): void {
    const count = io.sockets.adapter.rooms.get(roomId)?.size ?? 0;
    io.to(roomId).emit("viewer-count", { count });
  }

  io.on("connection", (socket) => {
    let pending = Promise.resolve();

    // Socket.io preserves delivery order, but asynchronous database operations can finish out of order.
    function enqueue(action: () => Promise<void>): void {
      pending = pending.then(async () => {
        if (socket.connected) await action();
      }).catch((error: unknown) => {
        if (error instanceof RoomNotFoundError) {
          socket.emit("room-error", { code: "ROOM_NOT_FOUND", message: error.message });
          return;
        }
        console.error("Room socket operation failed");
        socket.disconnect(true);
      });
    }

    function invalidPayload(): void {
      socket.emit("room-error", { code: "INVALID_PAYLOAD", message: "Invalid room event" });
    }

    socket.on("join-room", (payload) => enqueue(async () => {
      const parsed = joinRoomSchema.safeParse(payload);
      if (!parsed.success) return invalidPayload();
      const state = await roomState(parsed.data);
      if (!socket.connected) return;
      const { roomId } = parsed.data;
      const { member } = socket.data;
      if (member && member.roomId !== roomId) {
        const previous = member.roomId;
        await socket.leave(previous);
        announceCount(previous);
      }
      await socket.join(roomId);
      socket.data.member = { ...parsed.data, isHost: state.isHost };
      socket.emit("room-state", state);
      announceCount(roomId);
    }));

    function register(event: PlaybackEvent): void {
      socket.on(event, (payload) => enqueue(async () => {
        const parsed = playerTimeSchema.safeParse(payload);
        if (!parsed.success) return invalidPayload();
        const { member } = socket.data;
        if (!member?.isHost) {
          socket.emit("room-error", { code: "NOT_HOST", message: "Only the host controls playback" });
          return;
        }
        await updatePlayback(member, event, parsed.data.currentTime);
        socket.to(member.roomId).emit(event, parsed.data);
      }));
    }

    register("player-play");
    register("player-pause");
    register("player-seek");
    socket.on("player-sync", (payload) => enqueue(async () => {
      const parsed = playerTimeSchema.safeParse(payload);
      if (!parsed.success) return invalidPayload();
      const { member } = socket.data;
      if (!member?.isHost) {
        socket.emit("room-error", { code: "NOT_HOST", message: "Only the host controls playback" });
        return;
      }
      socket.to(member.roomId).emit("player-sync", parsed.data);
    }));
    socket.on("disconnect", () => {
      const { member } = socket.data;
      if (member) announceCount(member.roomId);
    });
  });
  return io;
}
