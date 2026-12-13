import { json, Router } from "express";
import type { MultipartUploadService } from "../services/multipartUpload";
import { requireHost } from "../services/upload";

export function uploadRoutes(uploads: MultipartUploadService): Router {
  const router = Router();
  router.use("/:roomId/uploads", async (req, _res, next) => {
    await requireHost(req.params.roomId, req.get("clientId"));
    next();
  });

  router.post("/:roomId/uploads/init", json(), async (req, res) => {
    res.json(await uploads.init(req.params.roomId, req.body));
  });

  router.post("/:roomId/uploads/part-url", json(), async (req, res) => {
    res.json(await uploads.partUrl(req.params.roomId, req.body));
  });

  // A manifest with 10,000 ETags can exceed the default JSON limit.
  router.post("/:roomId/uploads/complete", json({ limit: "4mb" }), async (req, res) => {
    await uploads.complete(req.params.roomId, req.body);
    res.json({ hasVideo: true });
  });

  router.post("/:roomId/uploads/abort", json(), async (req, res) => {
    await uploads.abort(req.params.roomId, req.body);
    res.sendStatus(204);
  });

  return router;
}
