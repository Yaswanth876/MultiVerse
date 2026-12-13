import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { io } from "socket.io-client";

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

test("compiled production server serves probes, creates a room and accepts a host over WebSocket", async t => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const origin = "https://watch.example";
  const db = await MongoMemoryServer.create();
  const uploads = await mkdtemp(join(tmpdir(), "watch-production-"));
  const server = spawn(process.execPath, ["dist/index.js"], {
    stdio: "inherit",
    env: {
      ...process.env, NODE_ENV: "production", PORT: String(port), CLIENT_ORIGIN: origin,
      MONGO_URI: db.getUri("video_stream_mvp"), STORAGE_DRIVER: "local",
      UPLOAD_DIR: uploads, MAX_UPLOAD_MB: "10", SIGNED_URL_TTL_SECONDS: "900",
    },
  });
  t.after(async () => {
    if (server.exitCode === null && !server.signalCode) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await db.stop();
    await rm(uploads, { recursive: true, force: true });
  });

  const signal = AbortSignal.timeout(20_000);
  let health;
  while (!health) {
    assert.equal(server.exitCode, null, "Server exited during startup");
    try {
      health = await fetch(base + "/health", { signal });
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
      await delay(100, undefined, { signal });
    }
  }
  assert.equal(health.status, 200);
  assert.equal((await health.json()).mongo, "connected");
  const ready = await fetch(base + "/ready", { signal });
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).status, "ready");
  const created = await fetch(base + "/api/rooms", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: "{}", signal,
  });
  assert.equal(created.status, 201);
  const { roomId, hostId, link } = await created.json();
  assert.equal(link, origin + "/room/" + roomId);

  const socket = io(base, {
    transports: ["websocket"], extraHeaders: { Origin: origin }, reconnection: false,
  });
  try {
    await once(socket, "connect", { signal });
    const state = once(socket, "room-state", { signal });
    socket.emit("join-room", { roomId, clientId: hostId });
    assert.equal((await state)[0].isHost, true);
  } finally {
    socket.disconnect();
  }
});
