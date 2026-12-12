import { Router } from "express";
import { z } from "zod";
import { joinRoomSchema } from "@shared/events";
import { createRoom, getRoom } from "../services/rooms";
import { videoUpload, type UploadConfig } from "../middleware/upload";
import { requireHost, saveVideo, NotHostError } from "../services/upload";
import { streamVideo } from "../services/video";
import type { RoomServer } from "../sockets/roomSocket";

const createBody = z.strictObject({
  clientId: joinRoomSchema.shape.clientId.optional(),
}).default({});

export function roomRoutes(origin: string, uploads: UploadConfig, io?: RoomServer): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const { clientId } = createBody.parse(req.body);
    res.status(201).json(await createRoom(origin, clientId));
  });

  router.get("/:roomId", async (req, res) => {
    res.json(await getRoom(req.params.roomId));
  });

  router.post("/:roomId/upload", async (req, _res, next) => {
    const id = joinRoomSchema.shape.clientId.safeParse(req.get("clientId"));
    if (!id.success) throw new NotHostError();
    await requireHost(req.params.roomId, id.data);
    next();
  }, videoUpload(uploads), async (req, res) => {
    await saveVideo(req.params.roomId, req.get("clientId")!, req.body, req.file?.path, io);
    res.json({ hasVideo: true });
  });

  router.get("/:roomId/video", async (req, res) => {
    await streamVideo(req.params.roomId, req.get("range"), res);
  });

  return router;
}
