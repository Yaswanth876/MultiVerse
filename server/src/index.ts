import { config } from "./config";
import mongoose from "mongoose";
import { createApp } from "./app";
import { createServer } from "node:http";
import { createRoomSocket } from "./sockets/roomSocket";
import { createStorageProvider } from "./storage";
import { prepareRoomCleanup } from "./models/Room";
import { runCleanup, startCleanup } from "./jobs/cleanup";
import { logger } from "./logger";

let draining = false;
let stopCleanup: (() => Promise<void>) | undefined;
const io = createRoomSocket(config.CLIENT_ORIGIN);
const storage = createStorageProvider(config);
const uploads = config.STORAGE_DRIVER === "r2"
  ? { storage, MAX_UPLOAD_MB: config.MAX_UPLOAD_MB }
  : config;
const server = createServer(createApp(config.CLIENT_ORIGIN, uploads, io, {
  roomLimits: config, isDraining: () => draining,
}));
io.attach(server);

async function shutdown(): Promise<void> {
  if (draining) return;
  draining = true;
  logger.info("Server shutting down");
  const deadline = setTimeout(() => {
    logger.fatal("Shutdown exceeded 30 seconds");
    process.exit(1);
  }, 30_000);
  deadline.unref();
  // Socket.io closes its attached HTTP server and waits for active requests.
  const results = await Promise.allSettled([stopCleanup?.(), io.close()]);
  if (results.some(result => result.status === "rejected")) {
    logger.error("Could not drain all server operations");
    process.exitCode = 1;
  }
  try {
    await mongoose.disconnect();
    logger.info("Server stopped");
  } catch {
    logger.error("MongoDB shutdown failed");
    process.exitCode = 1;
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
mongoose.connection.on("error", () => logger.error("MongoDB connection error"));
server.on("error", () => {
  logger.error("HTTP server error");
  process.exitCode = 1;
  void shutdown();
});

function mongoConnectOptions(uri: string): mongoose.ConnectOptions {
  const options: mongoose.ConnectOptions = { serverSelectionTimeoutMS: 10_000 };
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+(?:\/([^?]*))?/i.exec(uri);
  if (!match?.[1]) {
    options.dbName = "video_stream_mvp";
  }
  return options;
}

try {
  await mongoose.connect(config.MONGO_URI, mongoConnectOptions(config.MONGO_URI));
  logger.info("MongoDB connected");
  await prepareRoomCleanup();
  if (!draining) {
    stopCleanup = startCleanup(() => runCleanup(config, storage));
    server.listen(config.PORT, () => {
      logger.info({ port: config.PORT }, "Server listening");
    });
  }
} catch {
  if (!draining) {
    logger.fatal("Server startup failed. Check MongoDB connectivity and Room index permissions.");
    process.exitCode = 1;
    await shutdown();
  }
}
