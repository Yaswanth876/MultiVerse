import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createStorageProvider } from "../src/storage";
import { LocalStorageProvider, UnsupportedMultipartError } from "../src/storage/LocalStorageProvider";
import { MAX_RANGE_BYTES, StorageError } from "../src/storage/StorageProvider";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "watch-storage-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, "uploads");
  await mkdir(root);
  const storage = createStorageProvider({
    STORAGE_DRIVER: "local", NODE_ENV: "test", PORT: 5000, CLIENT_ORIGIN: [], ROOM_TTL_DAYS: 7,
    MAX_ACTIVE_ROOMS: 1000, MAX_ROOMS_PER_CLIENT: 5,
    MONGO_URI: "mongodb://localhost", UPLOAD_DIR: root, MAX_UPLOAD_MB: 500, SIGNED_URL_TTL_SECONDS: 900,
  });
  assert.ok(storage instanceof LocalStorageProvider);
  return { storage, directory, root };
}

test("local storage returns metadata, bounded inclusive bytes and idempotent deletion", async (t) => {
  const { storage, root } = await fixture(t);
  const key = "sample.mp4";
  await writeFile(join(root, key), "abcdef");
  assert.deepEqual(await storage.headObject(key), { size: 6, contentType: "video/mp4" });
  assert.deepEqual(await storage.readRange(key, 1, 3), Buffer.from("bcd"));
  assert.deepEqual(await storage.readRange(key, 5, 5), Buffer.from("f"));
  await assert.rejects(storage.readRange(key, -1, 3), RangeError);
  await assert.rejects(storage.readRange(key, 1.5, 3), RangeError);
  await assert.rejects(storage.readRange(key, 0, MAX_RANGE_BYTES), RangeError);
  await assert.rejects(storage.readRange(key, 6, 7), RangeError);
  await storage.deleteObject(key);
  await storage.deleteObject(key);
  await assert.rejects(storage.headObject(key), { code: "ENOENT" });
});

test("local keys cannot escape the upload root through paths or directory links", async (t) => {
  const { storage, directory, root } = await fixture(t);
  const outside = join(directory, "outside");
  await mkdir(outside);
  const file = join(outside, "other.mp4");
  await writeFile(file, "other");
  await symlink(outside, join(root, "link"), "junction");
  for (const key of [file, "../outside/other.mp4", "..\\outside\\other.mp4", "link/other.mp4"]) {
    await assert.rejects(storage.headObject(key), StorageError);
    await assert.rejects(storage.readRange(key, 0, 1), StorageError);
    await assert.rejects(storage.deleteObject(key), StorageError);
  }
});

test("local multipart operations explicitly report that they are unsupported", async (t) => {
  const { storage } = await fixture(t);
  await assert.rejects(storage.createMultipartUpload("clip.mp4", "video/mp4"), UnsupportedMultipartError);
  await assert.rejects(storage.getUploadPartUrl("clip.mp4", "id", 1), UnsupportedMultipartError);
  await assert.rejects(storage.completeMultipartUpload("clip.mp4", "id", []), UnsupportedMultipartError);
  await assert.rejects(storage.abortMultipartUpload("clip.mp4", "id"), UnsupportedMultipartError);
});
