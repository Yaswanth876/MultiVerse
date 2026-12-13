import { randomUUID } from "node:crypto";
import { resolve, extname } from "node:path";
import type { RequestHandler } from "express";
import multer from "multer";
import type { Config } from "../configSchema";
import { InvalidUploadError } from "../services/upload";

export type UploadConfig = Pick<Config, "UPLOAD_DIR" | "MAX_UPLOAD_MB">;

export function videoUpload(config: UploadConfig): RequestHandler {
  const maxBytes = Math.floor(config.MAX_UPLOAD_MB * 1024 * 1024);
  const receive = multer({
    storage: multer.diskStorage({
      destination: resolve(config.UPLOAD_DIR),
      filename: (_req, _file, done) => done(null, `${randomUUID()}.mp4`),
    }),
    limits: { fileSize: maxBytes, files: 1, fields: 0 },
    fileFilter: (_req, file, done) => {
      if (extname(file.originalname).toLowerCase() !== ".mp4" ||
          !["video/mp4", "application/octet-stream"].includes(file.mimetype)) {
        return done(new InvalidUploadError());
      }
      done(null, true);
    },
  }).single("video");

  return (req, res, next) => {
    receive(req, res, (error: unknown) => {
      if (error instanceof Error && /^(Multipart:|Unexpected end of form|Malformed part header)/.test(error.message)) {
        return next(new InvalidUploadError());
      }
      next(error);
    });
  };
}
