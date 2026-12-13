import { randomInt } from "node:crypto";
import type { Viewer } from "@shared/events";
import { Room } from "../models/Room";
import type { RoomServer } from "../sockets/roomSocket";

const limit = 24;

export function sanitizeNickname(input?: string, guestNumber = 0): string {
  const clean = (input ?? "").replace(/\s+/gu, " ").replace(/\p{Cc}/gu, "").replace(/ +/g, " ").trim();
  return Array.from(clean).slice(0, limit).join("").trimEnd() ||
    `Guest ${String(guestNumber).padStart(4, "0")}`;
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  for (let i = 2; taken.has(name); i++) {
    const suffix = " (" + i + ")";
    name = Array.from(base).slice(0, limit - suffix.length).join("").trimEnd() + suffix;
  }
  return name;
}

export class Presence {
  private readonly rooms = new Map<string, Map<string, Viewer>>();

  constructor(private readonly io: RoomServer) {}

  async set(roomId: string, socketId: string, viewerId: string, nickname?: string): Promise<void> {
    const members = this.rooms.get(roomId) ?? new Map<string, Viewer>();
    const taken = new Set<string>();
    for (const [id, viewer] of members) {
      if (id !== socketId) taken.add(viewer.nickname);
    }
    const base = sanitizeNickname(nickname, randomInt(10000));
    members.set(socketId, { viewerId, nickname: uniqueName(base, taken), isHost: false });
    this.rooms.set(roomId, members);
    await this.broadcast(roomId, members);
  }

  async leave(roomId: string, socketId: string): Promise<void> {
    const members = this.rooms.get(roomId);
    if (!members?.delete(socketId)) return;
    if (!members.size) this.rooms.delete(roomId);
    else await this.broadcast(roomId, members);
  }

  clear(roomId?: string): void {
    if (roomId === undefined) this.rooms.clear();
    else this.rooms.delete(roomId);
  }

  private async broadcast(roomId: string, members: Map<string, Viewer>): Promise<void> {
    const room = await Room.findOne({ roomId }).select("hostId").lean();
    if (!room || this.rooms.get(roomId) !== members) return;
    const viewers: Viewer[] = [];
    for (const [id, viewer] of members) {
      const member = this.io.sockets.sockets.get(id)?.data.member;
      if (member?.roomId !== roomId) continue;
      viewer.isHost = member.clientId === room.hostId;
      member.isHost = viewer.isHost;
      viewers.push({ ...viewer });
    }
    this.io.to(roomId).emit("viewer-count", { count: viewers.length });
    this.io.to(roomId).emit("viewers", { viewers });
  }
}
