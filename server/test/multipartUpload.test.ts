import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents, RoomStatePayload, ServerToClientEvents, VideoUpdatedPayload,
} from "@shared/events";
import { createApp } from "../src/app";
import { logger } from "../src/logger";
import { Room } from "../src/models/Room";
import { createRoom } from "../src/services/rooms";
import { createRoomSocket } from "../src/sockets/roomSocket";
import type { StorageProvider } from "../src/storage/StorageProvider";

const gib = 1024 ** 3;
const init = { fileName: "clip.mp4", fileSize: gib, contentType: "video/mp4" };
const uploadId = "storage-upload-id";
const parts = Array.from({ length: 64 }, (_, i) => ({ partNumber: i + 1, etag: `"etag-${i + 1}"` }));
const header = Buffer.from("000000106674797069736f6d00000000", "hex");
const origin = "https://watch.example";
let database: MongoMemoryServer;

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await database.stop();
});

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

function nextState(client: Client): Promise<RoomStatePayload> {
  return new Promise(resolve => client.once("room-state", resolve));
}

async function setup(t: TestContext, maxMb = 1024) {
  const storage = {
    createMultipartUpload: t.mock.fn(async () => uploadId),
    getUploadPartUrl: t.mock.fn(async () => "https://storage.example/part"),
    completeMultipartUpload: t.mock.fn(async (): Promise<void> => {}),
    abortMultipartUpload: t.mock.fn(async (): Promise<void> => {}),
    getPlaybackUrl: t.mock.fn(async () => "https://storage.example/video"),
    headObject: t.mock.fn(async () => ({ size: gib, contentType: "video/mp4" })),
    readRange: t.mock.fn(async () => header),
    deleteObject: t.mock.fn(async (): Promise<void> => {}),
  } satisfies StorageProvider;
  const sockets = createRoomSocket([origin], { STORAGE_DRIVER: "r2", UPLOAD_DIR: "./uploads" }, storage);
  const server = createServer(createApp([origin], { storage, MAX_UPLOAD_MB: maxMb }, sockets));
  sockets.attach(server);
  const clients: Client[] = [];
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await sockets.close();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const { roomId, hostId } = await createRoom(origin);
  const roomUrl = `${base}/api/rooms/${roomId}`;

  function post(route: string, body: unknown, clientId: string | null = hostId): Promise<Response> {
    return fetch(`${roomUrl}/uploads/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(clientId ? { clientId } : {}) },
      body: JSON.stringify(body),
    });
  }

  async function start(): Promise<string> {
    const response = await post("init", init);
    assert.equal(response.status, 200);
    const result = await response.json() as { key: string };
    assert.match(result.key, new RegExp(`^rooms/${roomId}/[a-f0-9-]{36}\\.mp4$`));
    assert.deepEqual(result, { key: result.key, uploadId, partSize: 16 * 1024 ** 2, partCount: 64 });
    return result.key;
  }

  async function join(clientId: string) {
    const client: Client = io(base, { transports: ["websocket"], reconnection: false });
    clients.push(client);
    const initial = nextState(client);
    client.emit("join-room", { roomId, clientId });
    return { client, initial: await initial };
  }

  return { roomId, hostId, roomUrl, storage, post, start, join };
}

test("1 GiB direct upload publishes verified media and resets host and guest playback", {
  timeout: 30000,
}, async (t) => {
  const { roomId, hostId, roomUrl, storage, post, start, join } = await setup(t);
  const oldKey = `rooms/${roomId}/old.mp4`;
  await Room.updateOne({ roomId }, { $set: {
    videoKey: oldKey, videoSize: 100, playback: { currentTime: 5, isPlaying: true, updatedAt: Date.now() },
  } });
  const host = await join(hostId);
  const guest = await join(randomUUID());
  assert.ok(host.initial.isPlaying);
  const key = await start();
  assert.deepEqual(storage.createMultipartUpload.mock.calls[0].arguments, [key, "video/mp4"]);
  const pending = await Room.findOne({ roomId }).lean();
  assert.ok(pending?.pendingUpload?.createdAt instanceof Date);
  assert.deepEqual(pending.pendingUpload, { uploadId, key, size: gib, createdAt: pending.pendingUpload.createdAt });
  assert.equal(pending?.videoKey, oldKey);
  const signed = await post("part-url", { uploadId, partNumber: 64 });
  assert.deepEqual(await signed.json(), { url: "https://storage.example/part" });
  assert.deepEqual(storage.getUploadPartUrl.mock.calls[0].arguments, [key, uploadId, 64]);

  function updates(client: Client) {
    const video = new Promise<VideoUpdatedPayload>(resolve => client.once("video-updated", resolve));
    return Promise.all([video, nextState(client)]);
  }
  const notifications = Promise.all([updates(host.client), updates(guest.client)]);
  const result = await post("complete", { uploadId, parts: [...parts].reverse() });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { hasVideo: true });
  assert.deepEqual(storage.completeMultipartUpload.mock.calls[0].arguments, [key, uploadId, parts]);
  assert.deepEqual(storage.headObject.mock.calls[0].arguments, [key]);
  assert.deepEqual(storage.readRange.mock.calls[0].arguments, [key, 0, 4095]);
  assert.deepEqual(storage.deleteObject.mock.calls[0].arguments, [oldKey]);
  const [[hostVideo, hostState], [guestVideo, guestState]] = await notifications;
  assert.deepEqual(hostVideo, guestVideo);
  assert.ok(hostVideo.hasVideo && hostVideo.version > 0);
  assert.equal(hostState.isHost, true);
  assert.equal(guestState.isHost, false);
  for (const state of [hostState, guestState]) {
    assert.ok(state.hasVideo);
    assert.equal(state.currentTime, 0);
    assert.equal(state.isPlaying, false);
  }
  const room = await Room.findOne({ roomId }).lean();
  assert.equal(room?.pendingUpload, null);
  assert.equal(room?.videoKey, key);
  assert.equal(room?.videoSize, gib);
  assert.equal(room?.videoMimeType, "video/mp4");
  assert.equal(room?.playback?.currentTime, 0);
  assert.equal(room?.playback?.isPlaying, false);
  assert.ok((await join(randomUUID())).initial.hasVideo);
  const metadata = await (await fetch(roomUrl)).json() as { hasVideo: boolean };
  assert.ok(metadata.hasVideo);
  assert.equal((await post("complete", { uploadId, parts })).status, 400);
  assert.equal(storage.completeMultipartUpload.mock.callCount(), 1);
});

test("all direct routes require the host and R2 mode disables single-request upload", async (t) => {
  const { roomUrl, storage, post } = await setup(t);
  for (const route of ["init", "part-url", "complete", "abort"]) {
    for (const client of [null, "invalid", randomUUID()]) {
      assert.equal((await post(route, {}, client)).status, 403);
    }
  }
  assert.equal((await fetch(`${roomUrl}/upload`, { method: "POST" })).status, 404);
  for (const operation of Object.values(storage)) assert.equal(operation.mock.callCount(), 0);
});

test("init rejects oversize, bad types, extensions, invalid sizes and client-selected keys", async (t) => {
  const { post, storage } = await setup(t);
  assert.equal((await post("init", { ...init, fileSize: gib + 1 })).status, 413);
  for (const invalid of [{ contentType: "text/plain" }, { fileName: "clip.mp4.txt" },
    { fileSize: 0 }, { fileSize: "42" }, { fileSize: 0.5 }, { key: "other" }]) {
    assert.equal((await post("init", { ...init, ...invalid })).status, 400);
  }
  assert.equal(storage.createMultipartUpload.mock.callCount(), 0);
});

test("pending upload rejects unknown IDs, invalid parts and duplicate init, and can be aborted", async (t) => {
  const { roomId, post, storage, start } = await setup(t);
  const key = await start();
  assert.equal((await post("init", init)).status, 409);
  assert.equal(storage.createMultipartUpload.mock.callCount(), 1);
  for (const partNumber of [0, 1.5, 65, 10001]) {
    assert.equal((await post("part-url", { uploadId, partNumber })).status, 400);
  }
  assert.equal((await post("part-url", { uploadId: "wrong", partNumber: 1 })).status, 400);
  assert.equal((await post("abort", { uploadId: "wrong" })).status, 400);
  assert.equal((await post("complete", { uploadId: "wrong", parts })).status, 400);
  for (const invalid of [parts.slice(1), [parts[1], ...parts.slice(1)], [{ partNumber: 1, etag: "" }]]) {
    assert.equal((await post("complete", { uploadId, parts: invalid })).status, 400);
  }
  assert.equal(storage.completeMultipartUpload.mock.callCount(), 0);
  assert.equal(storage.getUploadPartUrl.mock.callCount(), 0);
  assert.equal((await post("abort", { uploadId })).status, 204);
  assert.deepEqual(storage.abortMultipartUpload.mock.calls[0].arguments, [key, uploadId]);
  assert.equal((await Room.findOne({ roomId }).lean())?.pendingUpload, null);
  assert.equal((await post("part-url", { uploadId, partNumber: 1 })).status, 400);
});

for (const failure of ["bad ftyp", "wrong size"]) {
  test(`completion with ${failure} removes only the rejected object and returns 400`, async (t) => {
    const { roomId, post, storage, start } = await setup(t);
    await Room.updateOne({ roomId }, { $set: { videoKey: "previous.mp4", "playback.currentTime": 17 } });
    const key = await start();
    if (failure === "bad ftyp") storage.readRange.mock.mockImplementation(async () => Buffer.alloc(4096));
    else storage.headObject.mock.mockImplementation(async () => ({ size: gib - 1, contentType: "video/mp4" }));
    assert.equal((await post("complete", { uploadId, parts })).status, 400);
    assert.equal(storage.readRange.mock.callCount(), failure === "bad ftyp" ? 1 : 0);
    assert.equal(storage.deleteObject.mock.callCount(), 1);
    assert.deepEqual(storage.deleteObject.mock.calls[0].arguments, [key]);
    const room = await Room.findOne({ roomId }).lean();
    assert.equal(room?.pendingUpload, null);
    assert.equal(room?.videoKey, "previous.mp4");
    assert.equal(room?.playback?.currentTime, 17);
  });
}

test("a failed previous-object delete is logged without failing the replacement", async (t) => {
  const { roomId, post, storage, start } = await setup(t);
  const log = t.mock.method(logger, "error", () => {});
  await Room.updateOne({ roomId }, { $set: { videoKey: "previous.mp4" } });
  const key = await start();
  storage.deleteObject.mock.mockImplementation(async () => { throw new Error("private details"); });
  assert.equal((await post("complete", { uploadId, parts })).status, 200);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /private details/);
  assert.equal((await Room.findOne({ roomId }).lean())?.videoKey, key);
});

test("the 10,000 part limit permits a small last part and a large completion manifest", async (t) => {
  const { post, storage } = await setup(t, 200_000);
  const partSize = 16 * 1024 ** 2;
  const fileSize = partSize * 9999 + 1;
  assert.equal((await post("init", { ...init, fileSize: partSize * 10000 + 1 })).status, 413);
  const response = await post("init", { ...init, fileSize });
  assert.equal(response.status, 200);
  const result = await response.json() as { partCount: number };
  assert.equal(result.partCount, 10000);
  storage.headObject.mock.mockImplementation(async () => ({ size: fileSize, contentType: "video/mp4" }));
  const manifest = Array.from({ length: 10000 }, (_, i) => ({ partNumber: i + 1, etag: `etag-${i}` }));
  assert.equal((await post("complete", { uploadId, parts: manifest })).status, 200);
});

test("failure before storage completion keeps the upload abortable", async (t) => {
  const { post, start, storage } = await setup(t);
  await start();
  storage.completeMultipartUpload.mock.mockImplementation(async () => { throw new Error("unavailable"); });
  assert.equal((await post("complete", { uploadId, parts })).status, 500);
  assert.equal(storage.headObject.mock.callCount(), 0);
  assert.equal(storage.deleteObject.mock.callCount(), 0);
  assert.equal((await post("abort", { uploadId })).status, 204);
});
