import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents, RoomStatePayload, ServerToClientEvents, VideoUpdatedPayload, ViewersPayload,
} from "@shared/events";
import { computeCurrentTime } from "@shared/types";
import { Room } from "../src/models/Room";
import { createApp } from "../src/app";
import { createRoom, getRoom } from "../src/services/rooms";
import { createRoomSocket } from "../src/sockets/roomSocket";
import { PlaybackThrottle } from "../src/services/playbackThrottle";
import { LocalStorageProvider } from "../src/storage/LocalStorageProvider";
import { logger } from "../src/logger";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

async function startRoom(t: TestContext) {
  const database = await MongoMemoryServer.create();
  const directory = await mkdtemp(join(tmpdir(), "watch-socket-"));
  const origin = "https://watch.example";
  const origins = [origin, "https://other.example"];
  const sockets = createRoomSocket(origins, { STORAGE_DRIVER: "local", UPLOAD_DIR: directory }, new LocalStorageProvider(directory));
  const server = createServer(createApp(origins, { UPLOAD_DIR: directory, MAX_UPLOAD_MB: 1 }, sockets));
  sockets.attach(server);
  const clients: Client[] = [];
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await sockets.close();
    await mongoose.disconnect();
    await database.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await mongoose.connect(database.getUri());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const { roomId, hostId } = await createRoom(origin);

  const privateIds = new Set([hostId]);
  const received: unknown[][] = [];
  t.after(() => {
    const raw = JSON.stringify(received);
    assert.doesNotMatch(raw, /hostId|clientId|socketId/i);
    for (const id of privateIds) assert.equal(raw.includes(id), false, "private ID leaked");
  });

  function connect(clientOrigin?: string): Client {
    const client: Client = io(url, {
      transports: ["websocket"], reconnection: false,
      extraHeaders: clientOrigin ? { Origin: clientOrigin } : undefined,
    });
    client.on("connect", () => { if (client.id) privateIds.add(client.id); });
    client.onAnyOutgoing((event, payload: unknown) => {
      if (event === "join-room" && payload && typeof payload === "object" &&
        "clientId" in payload && typeof payload.clientId === "string") privateIds.add(payload.clientId);
    });
    client.onAny((_event, ...payload: unknown[]) => received.push(payload));
    clients.push(client);
    return client;
  }

  return { roomId, hostId, url, connect, origins };
}

test("each playback bucket allows ten events and refills one token every 100 ms", () => {
  let now = 0;
  const bucket = new PlaybackThrottle(() => now);
  for (let i = 0; i < 10; i++) assert.ok(bucket.take());
  assert.equal(bucket.take(), false);
  assert.ok(new PlaybackThrottle(() => now).take());
  now = 99;
  assert.equal(bucket.take(), false);
  now = 100;
  assert.ok(bucket.take());
  assert.equal(bucket.take(), false);
  now = 60_000;
  for (let i = 0; i < 10; i++) assert.ok(bucket.take());
  assert.equal(bucket.take(), false);
});

test("playback events share one socket budget and excess controls are dropped before persistence", {
  timeout: 30000,
}, async t => {
  const { roomId, hostId, connect } = await startRoom(t);
  const warning = t.mock.method(logger, "warn", () => {});
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const host = connect();
  const guest = connect();
  function join(client: Client, clientId: string): Promise<RoomStatePayload> {
    const result = new Promise<RoomStatePayload>(resolve => client.once("room-state", resolve));
    client.emit("join-room", { roomId, clientId });
    return result;
  }
  await join(host, hostId);
  const ready = nextViewers(guest);
  await join(guest, crypto.randomUUID());
  await ready;
  const events: number[] = [];
  guest.on("player-sync", event => events.push(event.currentTime));
  guest.on("player-seek", event => events.push(event.currentTime));
  for (let i = 1; i < 10; i++) host.emit("player-sync", { currentTime: i });
  host.emit("player-seek", { currentTime: 10 });
  host.emit("update-nickname", { nickname: "Over budget" });
  host.emit("player-play", { currentTime: 11 });
  host.emit("player-pause", { currentTime: 12 });
  host.emit("player-seek", { currentTime: 13 });
  host.emit("player-sync", { currentTime: 14 });
  // A subsequent join reads the stored state after all prior accepted events.
  const nextList = nextViewers(guest);
  const state = await join(host, hostId);
  assert.notEqual((await nextList).viewers[0].nickname, "Over budget");
  assert.equal(state.currentTime, 10);
  assert.equal(state.isPlaying, false);
  assert.equal(warning.mock.callCount(), 1);
  assert.ok(host.connected);
  const denied = new Promise<string>(resolve => guest.once("room-error", error => resolve(error.code)));
  guest.emit("player-sync", { currentTime: 15 });
  assert.equal(await denied, "NOT_HOST");
  now = 100;
  const resumed = new Promise<void>(resolve => guest.on("player-seek", event => {
    if (event.currentTime === 16) resolve();
  }));
  host.emit("player-seek", { currentTime: 16 });
  await resumed;
  assert.deepEqual(events, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16]);
});

test("Socket.io uses the origin allowlist for polling and WebSocket", { timeout: 30000 }, async (t) => {
  const { url, connect, origins } = await startRoom(t);
  const polling = `${url}/socket.io/?EIO=4&transport=polling`;
  function canConnect(origin: string): Promise<boolean> {
    const client = connect(origin);
    return new Promise(resolve => {
      client.once("connect", () => resolve(true));
      client.once("connect_error", () => resolve(false));
    });
  }

  for (const origin of origins) {
    const response = await fetch(polling, { method: "OPTIONS", headers: { Origin: origin } });
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(await canConnect(origin), true);
  }
  const denied = "https://unknown.example";
  const response = await fetch(polling, { headers: { Origin: denied } });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(await canConnect(denied), false);
});

test("room membership, host controls, persistence and late joins", { timeout: 30000 }, async (t) => {
  const { roomId, hostId, connect } = await startRoom(t);
  const host = connect();
  const guest = connect();
  const hostState = new Promise<boolean>((resolve) => host.once("room-state", state => resolve(state.isHost)));
  host.emit("join-room", { roomId, clientId: hostId });
  assert.equal(await hostState, true);
  const joined = new Promise<number>((resolve) => guest.once("viewer-count", value => resolve(value.count)));
  guest.emit("join-room", { roomId, clientId: crypto.randomUUID() });
  assert.equal(await joined, 2);

  for (const event of ["player-play", "player-pause", "player-seek", "player-sync"] as const) {
    const denied = new Promise<string>((resolve) => guest.once("room-error", error => resolve(error.code)));
    guest.emit(event, { currentTime: 10 });
    assert.equal(await denied, "NOT_HOST");
  }
  assert.equal((await getRoom(roomId)).playback.currentTime, 0);
  const invalid = new Promise<string>((resolve) => host.once("room-error", error => resolve(error.code)));
  host.emit("player-play", { currentTime: -1 });
  assert.equal(await invalid, "INVALID_PAYLOAD");
  const invalidSync = new Promise<string>((resolve) => host.once("room-error", error => resolve(error.code)));
  host.emit("player-sync", { currentTime: -1 });
  assert.equal(await invalidSync, "INVALID_PAYLOAD");

  let echoed = false;
  host.on("player-play", () => { echoed = true; });
  const playing = new Promise<number>((resolve) => guest.once("player-play", value => resolve(value.currentTime)));
  const seek = new Promise<number>((resolve) => guest.once("player-seek", value => resolve(value.currentTime)));
  host.emit("player-play", { currentTime: 2 });
  host.emit("player-seek", { currentTime: 12 });
  assert.equal(await playing, 2);
  assert.equal(await seek, 12);
  const { playback } = await getRoom(roomId);
  assert.equal(playback.isPlaying, true);
  assert.equal(playback.currentTime, 12);

  const playbackBeforeSync = (await getRoom(roomId)).playback;
  const synced = new Promise<number>((resolve) => guest.once("player-sync", value => resolve(value.currentTime)));
  host.emit("player-sync", { currentTime: 30 });
  assert.equal(await synced, 30);
  assert.deepEqual((await getRoom(roomId)).playback, playbackBeforeSync);

  const late = connect();
  const state = new Promise<RoomStatePayload>((resolve) => {
    late.once("room-state", resolve);
  });
  late.emit("join-room", { roomId, clientId: crypto.randomUUID() });
  const snapshot = await state;
  assert.equal(snapshot.isHost, false);
  assert.equal(snapshot.currentTime, computeCurrentTime(playback, snapshot.serverTime));
  const paused = new Promise<number>((resolve) => guest.once("player-pause", value => resolve(value.currentTime)));
  host.emit("player-pause", { currentTime: 15 });
  assert.equal(await paused, 15);
  assert.equal((await getRoom(roomId)).playback.isPlaying, false);
  assert.equal(echoed, false);
  const count = new Promise<number>((resolve) => host.once("viewer-count", value => resolve(value.count)));
  late.disconnect();
  assert.equal(await count, 2);
});

test("host uploads and replacements notify the connected guest and reset both players", {
  timeout: 30000,
}, async (t) => {
  const { roomId, hostId, url, connect } = await startRoom(t);
  const host = connect();
  const guest = connect();
  const guestId = crypto.randomUUID();

  function nextState(client: Client): Promise<RoomStatePayload> {
    return new Promise((resolve) => client.once("room-state", resolve));
  }

  function nextVideo(client: Client): Promise<VideoUpdatedPayload> {
    return new Promise((resolve) => client.once("video-updated", resolve));
  }

  function upload(clientId: string): Promise<Response> {
    // Minimal ftyp, mdat and moov boxes, sufficient for the upload validator.
    const mp4 = Buffer.from("000000106674797069736f6d00000000000000096d64617400000000096d6f6f7600", "hex");
    const body = new FormData();
    body.set("video", new Blob([mp4], { type: "video/mp4" }), "clip.mp4");
    return fetch(`${url}/api/rooms/${roomId}/upload`, { method: "POST", headers: { clientId }, body });
  }

  for (const [client, clientId] of [[host, hostId], [guest, guestId]] as const) {
    const initial = nextState(client);
    client.emit("join-room", { roomId, clientId });
    assert.equal((await initial).hasVideo, false);
  }

  const updates: VideoUpdatedPayload[] = [];
  guest.on("video-updated", (payload) => updates.push(payload));
  assert.equal((await upload(guestId)).status, 403);

  async function verifyUpload(): Promise<number> {
    const notifications = Promise.all([nextVideo(guest), nextVideo(host), nextState(guest), nextState(host)]);
    assert.equal((await upload(hostId)).status, 200);
    const [guestVideo, hostVideo, guestState, hostState] = await notifications;
    assert.equal(guestVideo.hasVideo, true);
    assert.ok(Number.isSafeInteger(guestVideo.version));
    assert.deepEqual(hostVideo, guestVideo);
    assert.equal(guestState.isHost, false);
    assert.equal(hostState.isHost, true);
    for (const state of [guestState, hostState]) {
      assert.equal(state.hasVideo, true);
      assert.equal(state.isPlaying, false);
      assert.equal(state.currentTime, 0);
    }
    return guestVideo.version;
  }

  const first = await verifyUpload();
  const playing = new Promise<void>((resolve) => guest.once("player-play", () => resolve()));
  host.emit("player-play", { currentTime: 5 });
  await playing;
  const replacement = await verifyUpload();
  assert.ok(replacement > first);
  assert.equal(updates.length, 2);
  const { playback } = await getRoom(roomId);
  assert.equal(playback.isPlaying, false);
  assert.equal(playback.currentTime, 0);
  const videoPath = (await Room.findOne({ roomId }).lean())?.videoPath;
  assert.ok(videoPath);
  assert.ok((await stat(videoPath)).isFile());
  const ended = new Promise<void>(resolve => guest.once("disconnect", () => resolve()));
  host.emit("end-party");
  await ended;
  await assert.rejects(stat(videoPath), { code: "ENOENT" });
});

function nextViewers(client: Client): Promise<ViewersPayload> {
  return new Promise(resolve => client.once("viewers", resolve));
}

test("viewers are unique, private, role-checked and updated across the room", { timeout: 30000 }, async t => {
  const { roomId, hostId, connect } = await startRoom(t);
  const host = connect();
  const guest = connect();
  const guestId = crypto.randomUUID();
  const first = nextViewers(host);
  host.emit("join-room", { roomId, clientId: hostId, nickname: " Sam " });
  const [original] = (await first).viewers;
  const joined = Promise.all([nextViewers(host), nextViewers(guest)]);
  const spoof = { roomId, clientId: guestId, nickname: "Sam", isHost: true };
  guest.emit("join-room", spoof);
  const [list, other] = await joined;
  assert.deepEqual(other, list);
  const [a, b] = list.viewers;
  for (const viewer of [a, b]) assert.match(viewer.viewerId, /^[a-f0-9-]{36}$/);
  assert.notEqual(a.viewerId, b.viewerId);
  assert.deepEqual(original, a);
  assert.deepEqual(list, { viewers: [
    { viewerId: a.viewerId, nickname: "Sam", isHost: true },
    { viewerId: b.viewerId, nickname: "Sam (2)", isHost: false },
  ] });

  await Room.updateOne({ roomId }, { hostId: guestId });
  const renamed = Promise.all([nextViewers(host), nextViewers(guest)]);
  guest.emit("update-nickname", { nickname: "  Pat   Lee " });
  const [updated, copy] = await renamed;
  assert.deepEqual(copy, updated);
  assert.deepEqual(updated.viewers, [
    { ...a, isHost: false }, { ...b, isHost: true, nickname: "Pat Lee" },
  ]);
  const duplicate = nextViewers(host);
  guest.emit("update-nickname", { nickname: "Sam" });
  assert.equal((await duplicate).viewers[1].nickname, "Sam (2)");
  const left = nextViewers(host);
  guest.disconnect();
  assert.deepEqual((await left).viewers, [{ ...a, isHost: false }]);
});

test("only host can end a party, both clients receive notice and the room cannot reopen", {
  timeout: 30000,
}, async t => {
  const { roomId, hostId, connect, url } = await startRoom(t);
  const host = connect();
  const guest = connect();
  for (const [client, clientId] of [[host, hostId], [guest, crypto.randomUUID()]] as const) {
    const joined = nextViewers(client);
    client.emit("join-room", { roomId, clientId });
    assert.match((await joined).viewers[0].nickname, /^Guest [0-9]{4}$/);
  }
  for (const args of [["update-nickname", { nickname: 42 }], ["end-party", {}]] as const) {
    const invalid = new Promise<string>(resolve => host.once("room-error", e => resolve(e.code)));
    Reflect.apply(host.emit, host, args);
    assert.equal(await invalid, "INVALID_PAYLOAD");
  }
  const denied = new Promise<string>(resolve => guest.once("room-error", e => resolve(e.code)));
  guest.emit("end-party");
  assert.equal(await denied, "NOT_HOST");
  const endpoint = url + "/api/rooms/" + roomId;
  assert.equal((await fetch(endpoint)).status, 200);
  const finished = [host, guest].map(client => {
    const notices: unknown[] = [];
    client.on("party-ended", payload => notices.push(payload));
    return new Promise<void>(resolve => client.once("disconnect", () => resolve())).then(() => {
      assert.deepEqual(notices, [{ reason: "host-ended" }]);
    });
  });
  host.emit("end-party");
  await Promise.all(finished);
  assert.equal((await fetch(endpoint)).status, 404);
  const late = connect();
  const rejected = new Promise<string>(resolve => late.once("room-error", e => resolve(e.code)));
  late.emit("join-room", { roomId, clientId: hostId });
  assert.equal(await rejected, "ROOM_NOT_FOUND");
});
