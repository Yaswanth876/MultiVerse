import { randomUUID } from "node:crypto";
import { PartyHostError, PartyService, type PartySettings, type Storage } from "../services/party";
import { Server } from "socket.io";
import {
  joinRoomSchema, playerTimeSchema, updateNicknameSchema, endPartySchema,
  type ClientToServerEvents, type ServerToClientEvents, type JoinRoomPayload,
} from "@shared/events";
import { roomState, updatePlayback, type PlaybackEvent } from "../services/playback";
import { RoomNotFoundError } from "../services/rooms";
import { PlaybackThrottle } from "../services/playbackThrottle";
import { logger } from "../logger";

interface RoomSocketData {
  member?: JoinRoomPayload & { isHost: boolean };
}

export type RoomServer = Server<ClientToServerEvents, ServerToClientEvents, {}, RoomSocketData>;

export function createRoomSocket(
  origins: readonly string[], settings: PartySettings, storage: Storage,
): RoomServer & { party: PartyService } {
  const io: RoomServer = new Server({
    cors: { origin: [...origins] },
    // WebSocket handshakes bypass browser CORS enforcement.
    allowRequest: (req, done) => {
      const { origin } = req.headers;
      done(null, origin === undefined || origins.includes(origin));
    },
  });

  const party = new PartyService(io, settings, storage);

  io.on("connection", (socket) => {
    const socketId = socket.id;
    const viewerId = randomUUID();
    const throttle = new PlaybackThrottle();
    let dropped = 0;
    let nextWarning = 0;
    let pending = Promise.resolve();
    logger.info({ socketId }, "Socket connected");
    socket.on("error", () => logger.error({ socketId }, "Socket error"));

    // Socket.io preserves delivery order, but asynchronous database operations can finish out of order.
    function enqueue(action: () => Promise<void>): void {
      pending = pending.then(async () => {
        if (socket.connected) await action();
      }).catch((error: unknown) => {
        if (error instanceof PartyHostError) {
          socket.emit("room-error", { code: "NOT_HOST", message: "Only the host can end the party" });
          return;
        }
        if (error instanceof RoomNotFoundError) {
          socket.emit("room-error", { code: "ROOM_NOT_FOUND", message: error.message });
          return;
        }
        logger.error({ socketId }, "Room socket operation failed");
        socket.disconnect(true);
      });
    }

    function invalidPayload(): void {
      socket.emit("room-error", { code: "INVALID_PAYLOAD", message: "Invalid room event" });
    }

    socket.on("join-room", (payload) => enqueue(async () => {
      const parsed = joinRoomSchema.safeParse(payload);
      if (!parsed.success) return invalidPayload();
      let state = await roomState(parsed.data);
      party.checkOpen(parsed.data.roomId);
      if (!socket.connected) return;
      const { roomId } = parsed.data;
      const { member } = socket.data;
      if (member && member.roomId !== roomId) {
        const previous = member.roomId;
        await socket.leave(previous);
        delete socket.data.member;
        await party.presence.leave(previous, socketId);
        state = await roomState(parsed.data);
        if (!socket.connected) return;
        party.checkOpen(roomId);
      }
      await socket.join(roomId);
      if (!socket.connected) return;
      socket.data.member = { roomId, clientId: parsed.data.clientId, isHost: state.isHost };
      socket.emit("room-state", state);
      await party.presence.set(roomId, socketId, viewerId, parsed.data.nickname);
    }));

    function allow(event: string): boolean {
      // Drop before queueing so a burst cannot build up behind a slow database write.
      if (!throttle.take()) {
        dropped++;
        const now = performance.now();
        if (now >= nextWarning) {
          logger.warn({ socketId, event, dropped }, "Socket events throttled");
          nextWarning = now + 1000;
        }
        return false;
      }
      return true;
    }

    socket.on("update-nickname", payload => {
      if (!allow("update-nickname")) return;
      enqueue(async () => {
        const parsed = updateNicknameSchema.safeParse(payload);
        const { member } = socket.data;
        if (!parsed.success || !member) return invalidPayload();
        party.checkOpen(member.roomId);
        await party.presence.set(member.roomId, socketId, viewerId, parsed.data.nickname);
      });
    });

    socket.on("end-party", (...args) => enqueue(async () => {
      if (!endPartySchema.safeParse(args).success) return invalidPayload();
      await party.end(socket.data.member);
    }));

    function register(event: PlaybackEvent | "player-sync"): void {
      socket.on(event, (payload) => {
        if (!allow(event)) return;
        enqueue(async () => {
          const parsed = playerTimeSchema.safeParse(payload);
          if (!parsed.success) return invalidPayload();
          const { member } = socket.data;
          if (!member?.isHost) {
            socket.emit("room-error", { code: "NOT_HOST", message: "Only the host controls playback" });
            return;
          }
          if (event !== "player-sync") await updatePlayback(member, event, parsed.data.currentTime);
          socket.to(member.roomId).emit(event, parsed.data);
        });
      });
    }

    register("player-play");
    register("player-pause");
    register("player-seek");
    register("player-sync");
    socket.on("disconnect", (reason) => {
      logger.info({ socketId, reason, dropped }, "Socket disconnected");
      const { member } = socket.data;
      if (member) {
        void party.presence.leave(member.roomId, socketId).catch(() => {
          logger.error({ socketId }, "Could not broadcast departure");
        });
      }
    });
  });
  return Object.assign(io, { party });
}
