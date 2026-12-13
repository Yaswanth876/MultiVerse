import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { createApp } from "../src/app";
import { Room } from "../src/models/Room";
import { createRoom } from "../src/services/rooms";
import type { StorageProvider } from "../src/storage/StorageProvider";

test("host uploads, file replacement and streaming", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "watch-upload-"));
  const database = await MongoMemoryServer.create();
  t.after(async () => {
    await mongoose.disconnect();
    await database.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await mongoose.connect(database.getUri());
  const origin = "https://watch.example";
  const server = createApp([origin], { UPLOAD_DIR: directory, MAX_UPLOAD_MB: 64 / 1024 ** 2 })
    .listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const room = await createRoom(origin);
  const base = `http://127.0.0.1:${address.port}/api/rooms/${room.roomId}`;
  const video = base + "/video";

  function upload(data: Uint8Array<ArrayBuffer>, name = "clip.mp4", clientId = room.hostId): Promise<Response> {
    const form = new FormData();
    form.set("video", new Blob([data], { type: "video/mp4" }), name);
    return fetch(base + "/upload", { method: "POST", headers: { clientId }, body: form });
  }

  // Small container fixture with the media box between the file type and movie boxes.
  const data = new Uint8Array(64);
  data.set(Buffer.from("000000106674797069736f6d00000000000000206d646174", "hex"));
  data.set(Buffer.from("000000106d6f6f76", "hex"), 48);
  assert.equal((await fetch(video)).status, 404);
  assert.equal((await upload(data, "clip.mp4", crypto.randomUUID())).status, 403);
  assert.equal((await upload(data, "clip.txt")).status, 400);
  assert.equal((await upload(new Uint8Array(32))).status, 400);
  assert.equal((await upload(new Uint8Array(65))).status, 413);
  assert.deepEqual(await readdir(directory), []);
  assert.equal((await upload(data)).status, 200);
  assert.equal((await upload(data)).status, 200);
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9-]{36}\.mp4$/);

  const full = await fetch(video);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("accept-ranges"), "bytes");
  assert.equal(full.headers.get("content-type"), "video/mp4");
  assert.deepEqual(new Uint8Array(await full.arrayBuffer()), data);
  const part = await fetch(video, { headers: { Range: "bytes=4-7" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 4-7/64");
  assert.equal(part.headers.get("content-length"), "4");
  assert.equal(await part.text(), "ftyp");
  const invalid = await fetch(video, { headers: { Range: "bytes=64-" } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */64");
});

test("r2 playback redirects to signed URL with no-store and returns 404 when videoKey is null", async (t) => {
  const database = await MongoMemoryServer.create();
  t.after(async () => {
    await mongoose.disconnect();
    await database.stop();
  });
  await mongoose.connect(database.getUri());

  const calls: Array<{ key: string; ttlSeconds: number }> = [];
  const signedUrl = "https://example-account.r2.cloudflarestorage.com/watch-test/rooms/demo/clip.mp4?X-Amz-Signature=abc";
  const storage: StorageProvider = {
    createMultipartUpload: async () => { throw new Error("not used"); },
    getUploadPartUrl: async () => { throw new Error("not used"); },
    completeMultipartUpload: async () => { throw new Error("not used"); },
    abortMultipartUpload: async () => { throw new Error("not used"); },
    getPlaybackUrl: async (key, ttlSeconds) => {
      calls.push({ key, ttlSeconds });
      return signedUrl;
    },
    headObject: async () => { throw new Error("not used"); },
    readRange: async () => { throw new Error("not used"); },
    deleteObject: async () => { throw new Error("not used"); },
  };

  const origin = "https://watch.example";
  const server = createApp([origin], { storage, MAX_UPLOAD_MB: 100, SIGNED_URL_TTL_SECONDS: 21_600 })
    .listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const emptyRoom = await createRoom(origin);
  const base = `http://127.0.0.1:${address.port}/api/rooms`;
  const missing = await fetch(`${base}/${emptyRoom.roomId}/video`, { redirect: "manual" });
  assert.equal(missing.status, 404);
  assert.equal(calls.length, 0);

  const r2Room = await createRoom(origin);
  const key = `rooms/${r2Room.roomId}/clip.mp4`;
  await Room.updateOne({ roomId: r2Room.roomId }, { $set: { videoKey: key, videoSize: 1024, videoPath: null } });

  const roomInfo = await fetch(`${base}/${r2Room.roomId}`);
  assert.equal(roomInfo.status, 200);
  assert.equal((await roomInfo.json()).hasVideo, true);

  const getRes = await fetch(`${base}/${r2Room.roomId}/video`, { redirect: "manual" });
  assert.equal(getRes.status, 302);
  assert.equal(getRes.headers.get("location"), signedUrl);
  assert.equal(getRes.headers.get("cache-control"), "no-store");

  const headRes = await fetch(`${base}/${r2Room.roomId}/video`, { method: "HEAD", redirect: "manual" });
  assert.equal(headRes.status, 302);
  assert.equal(headRes.headers.get("location"), signedUrl);
  assert.equal(headRes.headers.get("cache-control"), "no-store");

  assert.deepEqual(calls, [
    { key, ttlSeconds: 21_600 },
    { key, ttlSeconds: 21_600 },
  ]);
});
