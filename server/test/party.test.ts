import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { Room } from "../src/models/Room";
import { withUploadLock } from "../src/services/multipartUpload";
import { logger } from "../src/logger";
import { createRoomSocket } from "../src/sockets/roomSocket";

let database: MongoMemoryServer;

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await database.stop();
});

function setup(t: TestContext) {
  const member = { roomId: randomUUID(), clientId: randomUUID(), isHost: true };
  const room = { roomId: member.roomId, hostId: member.clientId, videoKey: "clip.mp4" };
  const storage = {
    deleteObject: t.mock.fn(async (_key: string): Promise<void> => {}),
    abortMultipartUpload: t.mock.fn(async () => {}),
  };
  const io = createRoomSocket([], { STORAGE_DRIVER: "r2", UPLOAD_DIR: "./uploads" }, storage);
  return { member, room, storage, party: io.party };
}

test("a failed storage delete is logged without details and the document is still deleted", async t => {
  const { member, room, storage, party } = setup(t);
  await Room.create(room);
  const error = t.mock.method(logger, "error", () => {});
  let existed = false;
  storage.deleteObject.mock.mockImplementation(async key => {
    existed = Boolean(await Room.exists({ roomId: member.roomId, videoKey: key }));
    throw new Error("private provider details");
  });
  await party.end(member);
  assert.ok(existed);
  assert.equal(error.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(error.mock.calls), /private provider details/);
  assert.equal(await Room.exists({ roomId: member.roomId }), null);
});

test("ending an already deleted room does nothing", async t => {
  const { member, storage, party } = setup(t);
  await party.end(member);
  assert.equal(storage.deleteObject.mock.callCount(), 0);
});

test("missing object is harmless and overlapping or repeated end calls delete only once", async t => {
  const { member, room, storage, party } = setup(t);
  await Room.create(room);
  const error = t.mock.method(logger, "error", () => {});
  storage.deleteObject.mock.mockImplementation(async () => {
    throw Object.assign(new Error(), { name: "NoSuchKey" });
  });
  await Promise.all([party.end(member), party.end(member)]);
  await party.end(member);
  assert.equal(await Room.exists({ roomId: member.roomId }), null);
  assert.equal(error.mock.callCount(), 0);
  assert.equal(storage.deleteObject.mock.callCount(), 1);
});

test("end waits for a running upload and removes its final video", async t => {
  const { member, room, storage, party } = setup(t);
  await Room.create(room);
  let end: Promise<void> | undefined;
  await withUploadLock(member.roomId, async () => {
    end = party.end(member);
    await Room.updateOne({ roomId: member.roomId }, { videoKey: "replacement.mp4" });
    assert.equal(storage.deleteObject.mock.callCount(), 0);
  });
  await end;
  assert.deepEqual(storage.deleteObject.mock.calls.map(call => call.arguments), [["replacement.mp4"]]);
  assert.equal(await Room.exists({ roomId: member.roomId }), null);
});
