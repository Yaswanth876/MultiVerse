import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { after, beforeEach, test } from "node:test";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { createStorageProvider } from "../src/storage";
import { R2StorageProvider } from "../src/storage/R2StorageProvider";
import { MAX_RANGE_BYTES, StorageError } from "../src/storage/StorageProvider";

const s3 = mockClient(S3Client);
beforeEach(() => s3.reset());
after(() => s3.restore());

const settings = {
  R2_ACCOUNT_ID: "example-account",
  R2_ACCESS_KEY_ID: "example-key",
  R2_SECRET_ACCESS_KEY: "example-secret",
  R2_BUCKET: "watch-test",
  SIGNED_URL_TTL_SECONDS: 900,
};
const provider = new R2StorageProvider(settings);
const key = "videos/sample clip.mp4";
const object = { Bucket: settings.R2_BUCKET, Key: key };
const uploadId = "upload+id/1";

test("R2 factory signs part and playback URLs locally with independent expiries", async () => {
  const storage = createStorageProvider({
    ...settings, SIGNED_URL_TTL_SECONDS: 3600, STORAGE_DRIVER: "r2", NODE_ENV: "test", PORT: 5000, CLIENT_ORIGIN: [],
    MONGO_URI: "mongodb://localhost", UPLOAD_DIR: "./uploads", MAX_UPLOAD_MB: 500, ROOM_TTL_DAYS: 7,
    MAX_ACTIVE_ROOMS: 1000, MAX_ROOMS_PER_CLIENT: 5,
  });
  assert.ok(storage instanceof R2StorageProvider);
  const part = new URL(await storage.getUploadPartUrl(key, uploadId, 3));
  const playback = new URL(await storage.getPlaybackUrl(key, 60));
  for (const url of [part, playback]) {
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, "example-account.r2.cloudflarestorage.com");
    assert.equal(decodeURIComponent(url.pathname), `/${settings.R2_BUCKET}/${key}`);
    assert.match(url.searchParams.get("X-Amz-Credential") ?? "", /\/auto\/s3\/aws4_request$/);
    assert.ok(url.searchParams.has("X-Amz-Signature"));
    assert.ok(!url.href.includes(settings.R2_SECRET_ACCESS_KEY));
  }
  assert.equal(part.searchParams.get("uploadId"), uploadId);
  assert.equal(part.searchParams.get("partNumber"), "3");
  assert.equal(part.searchParams.get("X-Amz-Expires"), "900");
  assert.ok(!part.searchParams.has("x-amz-checksum-crc32"));
  assert.equal(playback.searchParams.get("X-Amz-Expires"), "60");
  assert.ok(!playback.searchParams.has("uploadId"));
  await assert.rejects(storage.getPlaybackUrl(key, 604801), RangeError);
  await assert.rejects(storage.getUploadPartUrl(key, uploadId, 0), RangeError);
  assert.equal(s3.calls().length, 0);
});

test("R2 creates, orders multipart ETags for completion and aborts by upload ID", async () => {
  s3.on(CreateMultipartUploadCommand).resolves({ UploadId: uploadId });
  s3.on(CompleteMultipartUploadCommand).resolves({});
  s3.on(AbortMultipartUploadCommand).resolves({});
  assert.equal(await provider.createMultipartUpload(key, "video/mp4"), uploadId);
  assert.deepEqual(s3.commandCalls(CreateMultipartUploadCommand)[0].args[0].input,
    { ...object, ContentType: "video/mp4" });
  const parts = [{ partNumber: 2, etag: '"second"' }, { partNumber: 1, etag: '"first"' }];
  await provider.completeMultipartUpload(key, uploadId, parts);
  assert.equal(parts[0].partNumber, 2);
  assert.deepEqual(s3.commandCalls(CompleteMultipartUploadCommand)[0].args[0].input, {
    ...object, UploadId: uploadId,
    MultipartUpload: { Parts: [{ PartNumber: 1, ETag: '"first"' }, { PartNumber: 2, ETag: '"second"' }] },
  });
  await provider.abortMultipartUpload(key, uploadId);
  assert.deepEqual(s3.commandCalls(AbortMultipartUploadCommand)[0].args[0].input,
    { ...object, UploadId: uploadId });
});

test("R2 rejects incomplete responses and invalid completion requests", async () => {
  s3.on(CreateMultipartUploadCommand).resolves({});
  s3.on(HeadObjectCommand).resolves({});
  s3.on(GetObjectCommand).resolves({});
  await assert.rejects(provider.createMultipartUpload(key, "video/mp4"), StorageError);
  await assert.rejects(provider.headObject(key), StorageError);
  await assert.rejects(provider.readRange(key, 0, 10), StorageError);
  const part = { partNumber: 1, etag: "a" };
  await assert.rejects(provider.completeMultipartUpload(key, uploadId, [part, part]), StorageError);
  await assert.rejects(provider.completeMultipartUpload(key, uploadId, []), RangeError);
  assert.equal(s3.commandCalls(CompleteMultipartUploadCommand).length, 0);
});

test("R2 maps metadata, reads an inclusive range and deletes the correct key", async () => {
  s3.on(HeadObjectCommand).resolves({ ContentLength: 42, ContentType: "video/mp4" });
  s3.on(GetObjectCommand).callsFake(() => ({
    Body: Readable.from([Buffer.from("ab"), Buffer.from("cd")]),
  }));
  s3.on(DeleteObjectCommand).resolves({});
  assert.deepEqual(await provider.headObject(key), { size: 42, contentType: "video/mp4" });
  assert.deepEqual(s3.commandCalls(HeadObjectCommand)[0].args[0].input, object);
  assert.deepEqual(await provider.readRange(key, 2, 5), Buffer.from("abcd"));
  assert.deepEqual(s3.commandCalls(GetObjectCommand)[0].args[0].input, { ...object, Range: "bytes=2-5" });
  await provider.deleteObject(key);
  assert.deepEqual(s3.commandCalls(DeleteObjectCommand)[0].args[0].input, object);
});

test("R2 bounds the request and stops oversized response streams", async () => {
  await assert.rejects(provider.readRange(key, 0, MAX_RANGE_BYTES), RangeError);
  await assert.rejects(provider.readRange(key, 2, 1), RangeError);
  assert.equal(s3.calls().length, 0);
  const body = Readable.from([Buffer.alloc(4), Buffer.alloc(4)]);
  s3.on(GetObjectCommand).callsFake(() => ({ Body: body }));
  await assert.rejects(provider.readRange(key, 3, 6), StorageError);
  assert.ok(body.destroyed);
});
