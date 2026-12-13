import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server-core";

const PORT = process.env.PORT ?? "5000";
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

async function main(): Promise<void> {
  const database = await MongoMemoryServer.create();
  const uploadDir = mkdtempSync(path.join(tmpdir(), "watch-party-e2e-"));
  const tsxBin = path.resolve("node_modules/.bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

  const child = spawn(tsxBin, ["src/index.ts"], {
    cwd: path.resolve("server"),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT,
      MONGO_URI: database.getUri(),
      CLIENT_ORIGIN,
      STORAGE_DRIVER: "local",
      SIGNED_URL_TTL_SECONDS: "300",
      UPLOAD_DIR: uploadDir,
      MAX_UPLOAD_MB: "50",
    },
  });

  let stopping = false;
  async function cleanup(exitCode: number): Promise<void> {
    if (stopping) return;
    stopping = true;
    if (!child.killed) {
      child.kill("SIGTERM");
    }
    await database.stop();
    try {
      rmSync(uploadDir, { recursive: true, force: true });
    } catch {
      // Ignore temporary directory cleanup errors on Windows.
    }
    process.exit(exitCode);
  }

  process.on("SIGINT", () => void cleanup(0));
  process.on("SIGTERM", () => void cleanup(0));
  child.on("exit", (code) => void cleanup(code ?? 0));
}

void main();
