import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { RequestHandler } from "express";
import pino, { type DestinationStream, type Logger } from "pino";

export function createLogger(destination?: DestinationStream): Logger {
  return pino({
    redact: {
      paths: [
        "clientId", "clientid", "hostId", "headers", "req.headers", "req.rawHeaders",
        "req.body", "req.url", "res.headers", "authorization", "cookie", "password",
        "MONGO_URI", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
      ],
      remove: true,
    },
  }, destination ?? pino.destination({ sync: true }));
}

export const logger = createLogger();

export function requestLogger(log: Logger = logger): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    const ip = req.ip;
    res.setHeader("X-Request-Id", requestId);
    res.once("close", () => {
      // Only use route templates. URLs and request bodies may carry private data.
      const route: unknown = req.route?.path;
      const fields = {
        requestId, method: req.method, route: typeof route === "string" ? route : "unmatched",
        ip: ip && isIP(ip) ? ip : undefined,
        statusCode: res.statusCode, durationMs: Math.round(performance.now() - started),
        aborted: !res.writableFinished,
      };
      if (res.statusCode >= 400 || fields.aborted) log.warn(fields, "HTTP request");
      else log.info(fields, "HTTP request");
    });
    next();
  };
}
