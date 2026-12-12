import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents, RoomStatePayload, ServerToClientEvents, VideoUpdatedPayload,
} from "@shared/events";
import { computeCurrentTime } from "@shared/types";
import { createApp } from "../src/app";
import { createRoom, getRoom } from "../src/services/rooms";
import { createRoomSocket } from "../src/sockets/roomSocket";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

async function startRoom(t: TestContext) {
  const database = await MongoMemoryServer.create();
  const directory = await mkdtemp(join(tmpdir(), "watch-socket-"));
  const origin = "https://watch.example";
  const sockets = createRoomSocket(origin);
  const server = createServer(createApp(origin, { UPLOAD_DIR: directory, MAX_UPLOAD_MB: 1 }, sockets));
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

  function connect(): Client {
    const client: Client = io(url, { transports: ["websocket"], reconnection: false });
    clients.push(client);
    return client;
  }

  return { roomId, hostId, url, connect };
}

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
});
