import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { createApp } from "../src/app";
import { createRoom } from "../src/services/rooms";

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
