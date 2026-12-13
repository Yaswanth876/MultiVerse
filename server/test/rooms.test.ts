import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import type { CreateRoomResponse, RoomDTO } from "@shared/types";
import { createApp } from "../src/app";
import { Room } from "../src/models/Room";
import { LocalStorageProvider } from "../src/storage/LocalStorageProvider";

test("room creation, public metadata and invalid requests", async (t) => {
  const database = await MongoMemoryServer.create();
  t.after(async () => {
    await mongoose.disconnect();
    await database.stop();
  });
  await mongoose.connect(database.getUri());
  const origin = "https://watch.example";
  const directory = await mkdtemp(join(tmpdir(), "watch-rooms-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const alternate = "https://other.example";
  const server = createApp([origin, alternate], { UPLOAD_DIR: directory, MAX_UPLOAD_MB: 1 })
    .listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/rooms`;

  const clientId = crypto.randomUUID();
  const created = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: alternate },
    body: JSON.stringify({ clientId }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("access-control-allow-origin"), alternate);
  const room = await created.json() as CreateRoomResponse;
  assert.equal(room.hostId, clientId);
  assert.equal(room.link, `${origin}/room/${room.roomId}`);
  const stored = await Room.findOne({ roomId: room.roomId }).lean();
  assert.equal(stored?.videoKey, null);
  assert.equal(stored?.videoSize, null);

  const response = await fetch(`${url}/${room.roomId}`, { headers: { Origin: origin } });
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  const denied = await fetch(url, { method: "OPTIONS", headers: { Origin: "https://unknown.example" } });
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assert.equal(response.status, 200);
  const metadata = await response.json() as RoomDTO;
  assert.ok(Number.isFinite(metadata.playback.updatedAt));
  assert.deepEqual(metadata, {
    roomId: room.roomId,
    hasVideo: false,
    videoMimeType: null,
    playback: { isPlaying: false, currentTime: 0, updatedAt: metadata.playback.updatedAt },
  });
  assert.equal((await fetch(`${url}/invalid`)).status, 404);
  assert.equal((await fetch(`${url}/${crypto.randomUUID()}`)).status, 404);
  const invalid = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId: "bad" }),
  });
  assert.equal(invalid.status, 400);
  const empty = await fetch(url, { method: "POST" });
  assert.equal(empty.status, 201);
  const generated = await empty.json() as CreateRoomResponse;
  assert.ok(generated.hostId);
  assert.notEqual(generated.roomId, room.roomId);

  // Bypass schema defaults to reproduce a document saved before storage keys existed.
  const legacyId = crypto.randomUUID();
  const videoPath = join(directory, "legacy.mp4");
  await writeFile(videoPath, "legacy");
  await Room.collection.insertOne({ roomId: legacyId, hostId: clientId, videoPath });
  const legacy = await Room.findOne({ roomId: legacyId });
  assert.ok(legacy);
  assert.equal(legacy.videoPath, videoPath);
  assert.equal(legacy.videoKey, null);
  assert.equal(legacy.videoSize, null);
  const provider = new LocalStorageProvider(directory);
  const path = await provider.getPlaybackUrl("legacy.mp4", 60);
  assert.equal(path, `/api/rooms/${legacyId}/video`);
  const playback = await fetch(new URL(path, url));
  assert.equal(playback.status, 200);
  assert.equal(await playback.text(), "legacy");
  legacy.videoKey = "legacy.mp4";
  legacy.videoSize = 6;
  await legacy.save();
  const updated = await Room.findById(legacy._id).lean();
  assert.equal(updated?.videoKey, "legacy.mp4");
  assert.equal(updated?.videoSize, 6);
  assert.equal(updated?.videoPath, videoPath);
});
