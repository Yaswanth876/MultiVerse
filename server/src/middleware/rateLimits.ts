import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { logger } from "../logger";

function perMinute(identifier: string, limit: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit,
    identifier,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Try again later." },
    logger: {
      warn: () => logger.warn({ identifier }, "Rate limiter warning"),
      error: () => logger.error({ identifier }, "Rate limiter error"),
    },
  });
}

export function apiRateLimits(): Router {
  const router = Router();
  router.use(perMinute("api", 300));
  router.post("/rooms", perMinute("create-room", 10));
  router.post("/rooms/:roomId/uploads/init", perMinute("init-upload", 10));
  return router;
}
