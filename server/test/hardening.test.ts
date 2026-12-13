import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { createApp } from "../src/app";
import { createLogger, logger } from "../src/logger";
import { Room } from "../src/models/Room";
import { createRoom, type RoomLimits } from "../src/services/rooms";
import { LocalStorageProvider } from "../src/storage/LocalStorageProvider";

const origin = "https://watch.example";
let db: MongoMemoryServer;

before(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Room.init();
});

beforeEach(async () => {
  await Room.deleteMany({});
});

after(async () => {
  await mongoose.disconnect();
  await db.stop();
});

async function serve(t: TestContext, roomLimits?: RoomLimits) {
  let draining = false;
  const storage = new LocalStorageProvider("./uploads");
  const app = createApp([origin], { storage, MAX_UPLOAD_MB: 1 }, undefined, {
    roomLimits, isDraining: () => draining,
  });
  app.set("env", "production");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  return { app, base, storage, drain: () => { draining = true; } };
}

test("Helmet denies page content and keeps cross-origin video and API CORS available", async t => {
  const { app, base } = await serve(t);
  assert.equal(app.get("trust proxy"), 1);
  const health = await fetch(base + "/health", { headers: { Origin: origin } });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("access-control-allow-origin"), origin);
  assert.equal(health.headers.get("x-powered-by"), null);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.match(health.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.match(health.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  const video = await fetch(base + "/api/rooms/missing/video");
  assert.equal(video.headers.get("cross-origin-resource-policy"), "cross-origin");
});

test("health checks Mongo and readiness also reflects draining", async t => {
  const { base, drain } = await serve(t);
  assert.equal((await fetch(base + "/ready")).status, 200);
  drain();
  assert.equal((await fetch(base + "/ready")).status, 503);
  const health = await fetch(base + "/health");
  assert.deepEqual(await health.json(), { status: "ok", mongo: "connected" });
  await mongoose.disconnect();
  try {
    const offline = await serve(t);
    const unavailable = await fetch(offline.base + "/health");
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: "unhealthy", mongo: "disconnected" });
    assert.equal((await fetch(offline.base + "/ready")).status, 503);
  } finally {
    await mongoose.connect(db.getUri());
  }
});

test("strict POST budgets are separate per target and use the nearest forwarded IP", async t => {
  const { base } = await serve(t);
  const create = base + "/api/rooms";
  const init = create + "/unknown/uploads/init";
  function post(url: string, forwarded: string): Promise<Response> {
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": forwarded },
      body: JSON.stringify({ clientId: "invalid" }),
    });
  }
  for (const url of [create, init]) {
    for (let i = 1; i <= 10; i++) {
      const response = await post(url, `192.0.2.${i}, 198.51.100.1`);
      assert.equal(response.status, url === init ? 403 : 400);
    }
    const denied = await post(url + "/", "198.51.100.1");
    assert.equal(denied.status, 429);
    assert.ok(denied.headers.has("retry-after"));
    assert.ok(denied.headers.has("ratelimit"));
    assert.deepEqual(await denied.json(), { error: "Too many requests. Try again later." });
    assert.equal((await post(url, "198.51.100.2")).status, url === init ? 403 : 400);
  }
  const allowed = await fetch(create + "/missing", { headers: { "x-forwarded-for": "198.51.100.1" } });
  assert.equal(allowed.status, 404);
});

test("general API limiter spans routes and excludes health probes", async t => {
  const { base } = await serve(t);
  t.mock.method(logger, "warn", () => {});
  for (let batch = 0; batch < 15; batch++) {
    await Promise.all(Array.from({ length: 20 }, async (_, i) => {
      const response = await fetch(`${base}/api/missing-${i}`);
      await response.text();
      assert.equal(response.status, 404);
    }));
  }
  assert.equal((await fetch(base + "/api/rooms/missing")).status, 429);
  assert.equal((await fetch(base + "/health")).status, 200);
  assert.equal((await fetch(base + "/ready")).status, 200);
});

test("parallel creations respect per-client and total capacity while expired rooms do not count", async t => {
  const { base } = await serve(t, { ROOM_TTL_DAYS: 2, MAX_ROOMS_PER_CLIENT: 2, MAX_ACTIVE_ROOMS: 3 });
  const clientId = randomUUID();
  await Room.create({ roomId: randomUUID(), hostId: clientId, createdAt: new Date(Date.now() - 3 * 86_400_000) });
  async function post(id: string): Promise<number> {
    const response = await fetch(base + "/api/rooms", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId: id }),
    });
    return response.status;
  }
  assert.deepEqual((await Promise.all([post(clientId), post(clientId), post(clientId)])).sort(), [201, 201, 429]);
  assert.deepEqual((await Promise.all([post(randomUUID()), post(randomUUID())])).sort(), [201, 429]);
  assert.equal(await Room.countDocuments(), 4);
});

test("request logs and production errors omit headers, bodies, query strings and storage details", async t => {
  const { base, storage } = await serve(t);
  const { roomId, hostId } = await createRoom(origin);
  const secret = "private-test-value";
  t.mock.method(storage, "createMultipartUpload", async () => { throw new Error(secret); });
  const errors = t.mock.method(logger, "error", () => {});
  const requests = t.mock.method(logger, "warn", () => {});
  const response = await fetch(`${base}/api/rooms/${roomId}/uploads/init?token=${secret}`, {
    method: "POST",
    headers: { clientId: hostId, authorization: secret, cookie: secret, "content-type": "application/json" },
    body: JSON.stringify({ fileName: secret + ".mp4", fileSize: 64, contentType: "video/mp4" }),
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Internal server error" });
  const id = response.headers.get("x-request-id");
  assert.ok(id);
  const records = [errors, requests].map(mock => JSON.stringify(mock.mock.calls[0].arguments));
  for (const line of records) {
    assert.ok(line.includes(id));
    assert.ok(!line.includes(secret) && !line.includes(hostId));
  }
  let serialized = "";
  const output = createLogger({ write: line => { serialized += line; } });
  output.info({ clientId: hostId, req: { headers: { clientid: hostId, cookie: secret } }, MONGO_URI: secret }, "test");
  assert.ok(serialized.includes("test"));
  assert.ok(!serialized.includes(hostId) && !serialized.includes(secret));
});
