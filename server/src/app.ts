import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { MulterError } from "multer";
import type { UploadConfig } from "./middleware/upload";
import { InvalidUploadError, NotHostError } from "./services/upload";
import { VideoNotFoundError } from "./services/video";
import express, { type Express, type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { roomRoutes } from "./routes/rooms";
import { uploadRoutes } from "./routes/uploads";
import { apiRateLimits } from "./middleware/rateLimits";
import { logger, requestLogger } from "./logger";
import {
  MultipartUploadService, MultipartValidationError, UploadConflictError, UploadLimitError,
} from "./services/multipartUpload";
import type { StorageProvider } from "./storage/StorageProvider";
import { RoomLimitError, RoomNotFoundError, type RoomLimits } from "./services/rooms";
import type { RoomServer } from "./sockets/roomSocket";

const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  const requestId = res.getHeader("X-Request-Id");
  if (res.headersSent) {
    logger.warn({ requestId }, "Response interrupted after headers were sent");
    res.destroy();
    return;
  }

  if (error instanceof RoomNotFoundError || error instanceof VideoNotFoundError) {
    res.status(404).json({ error: error.message });
  } else if (error instanceof NotHostError) {
    res.status(403).json({ error: error.message });
  } else if (error instanceof UploadConflictError) {
    res.status(409).json({ error: error.message });
  } else if (error instanceof RoomLimitError) {
    res.status(429).json({ error: error.message });
  } else if (error instanceof UploadLimitError || (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE")) {
    res.status(413).json({ error: "Video exceeds the upload limit" });
  } else if (error instanceof InvalidUploadError || error instanceof MultipartValidationError || error instanceof MulterError) {
    res.status(400).json({ error: error.message });
  } else if (error instanceof ZodError || (error instanceof SyntaxError && "body" in error)) {
    res.status(400).json({ error: "Invalid request body" });
  } else if (error instanceof Error && "status" in error && error.status === 413) {
    res.status(413).json({ error: "Request too large" });
  } else {
    logger.error({ requestId }, "Unhandled request error");
    res.status(500).json({ error: "Internal server error" });
  }
};

type DirectUploads = { storage: StorageProvider; MAX_UPLOAD_MB: number; SIGNED_URL_TTL_SECONDS?: number };

interface AppOptions {
  roomLimits?: RoomLimits;
  isDraining?: () => boolean;
}

export function createApp(
  origins: readonly string[], uploads: UploadConfig | DirectUploads, io?: RoomServer, options: AppOptions = {},
): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(requestLogger());
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"],
      },
    },
    frameguard: { action: "deny" },
  }));
  app.use(cors({ origin: [...origins] }));
  app.get("/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? "ok" : "unhealthy", mongo: connected ? "connected" : "disconnected",
    });
  });
  app.get("/ready", (_req, res) => {
    const ready = mongoose.connection.readyState === 1 && !options.isDraining?.();
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready" });
  });
  app.use("/api", apiRateLimits());
  // The browser loads this endpoint from the separate client origin via <video>.
  app.get("/api/rooms/:roomId/video", helmet.crossOriginResourcePolicy({ policy: "cross-origin" }));
  if ("storage" in uploads) {
    const service = new MultipartUploadService(uploads.storage, uploads.MAX_UPLOAD_MB, io);
    app.use("/api/rooms", uploadRoutes(service));
  }
  app.use(express.json());
  const isDirect = "storage" in uploads;
  const playback = isDirect
    ? { storage: uploads.storage, signedUrlTtlSeconds: uploads.SIGNED_URL_TTL_SECONDS ?? 21_600 }
    : undefined;
  app.use("/api/rooms", roomRoutes(origins[0], isDirect ? undefined : uploads, io, options.roomLimits, playback));
  app.use((_req, res) => { res.status(404).json({ error: "Not found" }); });
  app.use(handleError);
  return app;
}
