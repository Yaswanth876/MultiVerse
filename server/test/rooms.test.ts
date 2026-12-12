import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import type { CreateRoomResponse, RoomDTO } from "@shared/types";
import { createApp } from "../src/app";

test("room creation, public metadata and invalid requests", async (t) => {
  const database = await MongoMemoryServer.create();
  t.after(async () => {
    await mongoose.disconnect();
    await database.stop();
  });
  await mongoose.connect(database.getUri());
  const origin = "https://watch.example";
  const server = createApp(origin).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/rooms`;

  const clientId = crypto.randomUUID();
  const created = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId }),
  });
  assert.equal(created.status, 201);
  const room = await created.json() as CreateRoomResponse;
  assert.equal(room.hostId, clientId);
  assert.equal(room.link, `${origin}/room/${room.roomId}`);

  const response = await fetch(`${url}/${room.roomId}`);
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
});
