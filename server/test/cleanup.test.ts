import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { runCleanup, startCleanup, type CleanupCounts } from "../src/jobs/cleanup";
import { prepareRoomCleanup, Room } from "../src/models/Room";
import { withUploadLock } from "../src/services/multipartUpload";
import { LocalStorageProvider } from "../src/storage/LocalStorageProvider";
import { logger } from "../src/logger";

const day = 86_400_000;
const interval = 30 * 60 * 1000;
const settings = { ROOM_TTL_DAYS: 7, STORAGE_DRIVER: "r2", UPLOAD_DIR: "./uploads" } as const;
const empty: CleanupCounts = { roomsDeleted: 0, videosRemoved: 0, uploadsCleared: 0, failed: 0, skipped: 0 };
let database: MongoMemoryServer;

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
  await Room.init();
});

beforeEach(async () => {
  await Room.deleteMany({});
});

after(async () => {
  await mongoose.disconnect();
  await database.stop();
});

function mockStorage(t: TestContext) {
  return {
    deleteObject: t.mock.fn(async (_key: string): Promise<void> => {}),
    abortMultipartUpload: t.mock.fn(async (_key: string, _id: string): Promise<void> => {}),
  };
}

function room(age: number) {
  return { roomId: randomUUID(), hostId: randomUUID(), createdAt: new Date(Date.now() - age) };
}

function pending(age: number) {
  return { key: randomUUID(), uploadId: randomUUID(), size: 123, createdAt: new Date(Date.now() - age) };
}

test("startup replaces only the createdAt TTL and timestamps legacy uploads once", async () => {
  await Room.collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: 604800 });
  await Room.collection.createIndex({ hostId: 1 }, { name: "unrelated" });
  const legacy = room(3 * day);
  await Room.collection.insertOne({
    ...legacy, pendingUpload: { key: "legacy", uploadId: "id", size: 42 },
  });
  const start = Date.now();
  await prepareRoomCleanup();
  const migrated = await Room.findOne({ roomId: legacy.roomId }).lean();
  const createdAt = migrated?.pendingUpload?.createdAt;
  assert.ok(createdAt && createdAt.getTime() >= start);
  await prepareRoomCleanup();
  const reloaded = await Room.findById(migrated?._id).lean();
  assert.deepEqual(reloaded?.pendingUpload?.createdAt, createdAt);
  const indexes = await Room.collection.listIndexes().toArray();
  assert.ok(indexes.some(i => i.key.createdAt === 1));
  assert.ok(indexes.every(i => i.expireAfterSeconds === undefined));
  assert.ok(indexes.some(i => i.name === "unrelated"));
  assert.ok(indexes.some(i => i.key.roomId === 1 && i.unique));
  assert.ok(indexes.some(i => i.key["pendingUpload.createdAt"] === 1));
});

test("strict age boundaries, abort before expiry, storage before document, and repeat runs", async t => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const storage = mockStorage(t);
  const old = await Room.create({ ...room(7 * day + 1), videoKey: "old", pendingUpload: pending(0) });
  const fresh = await Room.create({ ...room(7 * day), videoKey: "current", pendingUpload: pending(day) });
  const live = await Room.create({ ...room(2 * day), videoKey: "live", pendingUpload: pending(day + 1) });
  await Room.create(room(8 * day));
  storage.deleteObject.mock.mockImplementation(async key => {
    assert.equal(key, "old");
    const current = await Room.findById(old._id).lean();
    assert.equal(current?.pendingUpload, null);
    assert.equal(current?.videoKey, key);
  });
  const counts = await runCleanup(settings, storage);
  assert.deepEqual(counts, { ...empty, roomsDeleted: 2, videosRemoved: 1, uploadsCleared: 2 });
  assert.equal(await Room.findById(old._id), null);
  assert.ok((await Room.findById(fresh._id).lean())?.pendingUpload);
  const kept = await Room.findById(live._id).lean();
  assert.equal(kept?.pendingUpload, null);
  assert.equal(kept?.videoKey, "live");
  assert.deepEqual(storage.abortMultipartUpload.mock.calls.map(call => call.arguments).sort(), [
    [old.pendingUpload?.key, old.pendingUpload?.uploadId],
    [live.pendingUpload?.key, live.pendingUpload?.uploadId],
  ].sort());
  assert.deepEqual(await runCleanup(settings, storage), empty);
  assert.equal(storage.deleteObject.mock.callCount(), 1);
  assert.equal(storage.abortMultipartUpload.mock.callCount(), 2);
});

test("missing objects and already aborted uploads are safe, other failures retain references for retry", async t => {
  const storage = mockStorage(t);
  const overdue = await Room.create({ ...room(3 * day), videoKey: "denied" });
  const active = await Room.create({ ...room(0), pendingUpload: pending(2 * day) });
  await Room.create({ ...room(3 * day), videoKey: "gone", pendingUpload: pending(2 * day) });
  storage.abortMultipartUpload.mock.mockImplementation(async key => {
    if (key === active.pendingUpload?.key) throw new Error("storage offline");
    throw Object.assign(new Error(), { name: "NoSuchUpload" });
  });
  storage.deleteObject.mock.mockImplementation(async key => {
    if (key === "denied") throw Object.assign(new Error(), { name: "AccessDenied" });
    throw Object.assign(new Error(), { name: "NoSuchKey" });
  });
  const shorter = { ...settings, ROOM_TTL_DAYS: 2 };
  const first = await runCleanup(shorter, storage);
  assert.equal(first.failed, 2);
  assert.equal(first.roomsDeleted, 1);
  assert.equal((await Room.findById(overdue._id).lean())?.videoKey, "denied");
  assert.ok((await Room.findById(active._id).lean())?.pendingUpload);
  const second = await runCleanup(shorter, mockStorage(t));
  assert.deepEqual(second, { ...empty, roomsDeleted: 1, videosRemoved: 1, uploadsCleared: 1 });
});

test("local cleanup removes legacy files, tolerates missing files and rejects paths outside UPLOAD_DIR", async t => {
  const root = await mkdtemp(join(tmpdir(), "watch-cleanup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const videoPath = join(root, "clip.mp4");
  await writeFile(videoPath, "clip");
  await Room.create({ ...room(8 * day), videoPath });
  await Room.create({ ...room(8 * day), videoPath: join(root, "missing.mp4") });
  const unsafe = await Room.create({ ...room(8 * day), videoPath: join(root, "..", "outside.mp4") });
  const counts = await runCleanup({ ...settings, STORAGE_DRIVER: "local", UPLOAD_DIR: root },
    new LocalStorageProvider(root));
  assert.equal(counts.roomsDeleted, 2);
  assert.equal(counts.failed, 1);
  await assert.rejects(stat(videoPath), { code: "ENOENT" });
  assert.ok(await Room.exists({ _id: unsafe._id }));
});

test("cleanup skips a finishing upload and never removes a concurrent replacement", async t => {
  const storage = mockStorage(t);
  const current = await Room.create({ ...room(8 * day), videoKey: "old", pendingUpload: pending(2 * day) });
  await withUploadLock(current.roomId, async () => {
    assert.equal((await runCleanup(settings, storage)).skipped, 1);
    assert.equal(storage.abortMultipartUpload.mock.callCount(), 0);
    assert.equal(storage.deleteObject.mock.callCount(), 0);
  });
  storage.deleteObject.mock.mockImplementation(async () => {
    await Room.updateOne({ _id: current._id }, { $set: { videoKey: "replacement" } });
  });
  assert.equal((await runCleanup(settings, storage)).skipped, 1);
  assert.equal((await Room.findById(current._id).lean())?.videoKey, "replacement");
});

test("scheduler runs at 30 minutes, prevents overlap and drains before shutdown", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const log = t.mock.method(logger, "info", () => {});
  let finish!: (counts: CleanupCounts) => void;
  const run = t.mock.fn(() => new Promise<CleanupCounts>(resolve => { finish = resolve; }));
  const stop = startCleanup(run);
  t.mock.timers.tick(interval - 1);
  assert.equal(run.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(run.mock.callCount(), 1);
  t.mock.timers.tick(interval);
  assert.equal(run.mock.callCount(), 1);
  const drained = stop();
  finish(empty);
  await drained;
  assert.deepEqual(log.mock.calls[0].arguments, [empty, "Room cleanup"]);
  t.mock.timers.tick(interval);
  assert.equal(run.mock.callCount(), 1);
});

test("the first scheduled sweep expires newly eligible rooms and aborts newly stale uploads", async t => {
  const storage = mockStorage(t);
  const old = await Room.create({ ...room(7 * day - interval / 2), videoKey: "sweep.mp4" });
  const live = await Room.create({ ...room(day), pendingUpload: pending(day - interval / 2) });
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now });
  const log = t.mock.method(logger, "info", () => {});
  const stop = startCleanup(() => runCleanup(settings, storage));
  t.mock.timers.tick(interval - 1);
  assert.equal(storage.deleteObject.mock.callCount(), 0);
  assert.equal(storage.abortMultipartUpload.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await stop();
  assert.deepEqual(log.mock.calls[0].arguments[0], {
    ...empty, roomsDeleted: 1, videosRemoved: 1, uploadsCleared: 1,
  });
  assert.deepEqual(storage.deleteObject.mock.calls[0].arguments, ["sweep.mp4"]);
  assert.equal(await Room.findById(old._id), null);
  assert.equal((await Room.findById(live._id).lean())?.pendingUpload, null);
});

test("a rejected run is logged without sensitive details and retried on the next interval", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const error = t.mock.method(logger, "error", () => {});
  t.mock.method(logger, "info", () => {});
  const run = t.mock.fn(async () => empty);
  run.mock.mockImplementationOnce(async () => { throw new Error("private details"); });
  const stop = startCleanup(run);
  t.mock.timers.tick(interval);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(error.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(error.mock.calls[0].arguments), /private details/);
  t.mock.timers.tick(interval);
  await stop();
  assert.equal(run.mock.callCount(), 2);
});
