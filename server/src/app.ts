import cors from "cors";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { MulterError } from "multer";
import { uploadConfig, type UploadConfig } from "./middleware/upload";
import { InvalidUploadError, NotHostError } from "./services/upload";
import { VideoNotFoundError } from "./services/video";
import express, { type Express, type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { roomRoutes } from "./routes/rooms";
import { RoomNotFoundError } from "./services/rooms";
import type { RoomServer } from "./sockets/roomSocket";

const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof RoomNotFoundError || error instanceof VideoNotFoundError) {
    res.status(404).json({ error: error.message });
  } else if (error instanceof NotHostError) {
    res.status(403).json({ error: error.message });
  } else if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: "Video exceeds the upload limit" });
  } else if (error instanceof InvalidUploadError || error instanceof MulterError) {
    res.status(400).json({ error: error.message });
  } else if (error instanceof ZodError || (error instanceof SyntaxError && "body" in error)) {
    res.status(400).json({ error: "Invalid request body" });
  } else if (error instanceof Error && "status" in error && error.status === 413) {
    res.status(413).json({ error: "Request too large" });
  } else {
    res.status(500).json({ error: "Internal server error" });
  }
};

function readUploadConfig(): UploadConfig {
  const defaults = dotenv.parse(readFileSync(new URL("../.env.example", import.meta.url)));
  return uploadConfig.parse({ ...defaults, ...process.env });
}

export function createApp(origin: string, uploads = readUploadConfig(), io?: RoomServer): Express {
  const app = express();
  app.use(cors({ origin }));
  app.use(express.json());
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/rooms", roomRoutes(origin, uploads, io));
  app.use(handleError);
  return app;
}
