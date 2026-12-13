# MultiVerse Deployment Guide (Atlas + Cloudflare R2 + Render)

The repository includes [render.yaml](../render.yaml) for deploying the backend web service (`watch-party-api`) and frontend static site (`watch-party-client`) from the repository root.

> [!NOTE]
> **Render Free Tier:** The backend web service sleeps after about 15 minutes of inactivity. Before a demo or viewing session, open `https://<your-backend>.onrender.com/health` and wait for `{"status":"ok","mongo":"connected"}` before sharing room links.

---

## Deploy Order

### 1. MongoDB Atlas
1. Create a free-tier M0 cluster in MongoDB Atlas.
2. Create a database user with read/write permissions on `video_stream_mvp`.
3. Under **Network Access**, allow access from Render (or `0.0.0.0/0` for dynamic free-tier outbound IPs).
4. Copy the `mongodb+srv://` connection string:
   ```text
   mongodb+srv://<username>:<password>@<cluster>.mongodb.net/video_stream_mvp?retryWrites=true&w=majority
   ```
   If the URI omits a database name, the server automatically defaults `dbName` to `video_stream_mvp`.

### 2. Cloudflare R2
1. Create a private R2 bucket (for example, `watch-party-videos`).
2. Create an R2 API token with **Object Read & Write** permissions scoped to that bucket and record:
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET`
3. In the bucket **Settings → CORS Policy**, paste [docs/r2-cors.json](r2-cors.json). Keep `http://localhost:5173` if you also test locally, and replace `https://your-frontend.onrender.com` after step 4.
4. In the bucket **Settings → Object lifecycle rules**, add a rule:
   - **Rule name:** `abort-incomplete-multipart-uploads`
   - **Action:** Abort incomplete multipart uploads
   - **After:** `1` day

### 3. Render Backend (`watch-party-api`)
1. Connect the repository in Render using **Blueprints** (`render.yaml`) or create a **Web Service** with **Root Directory** left blank so npm workspaces can resolve `shared/`.
   - **Runtime:** Node (`NODE_VERSION=22.12.0`)
   - **Build Command:** `npm ci --include=dev && npm run build -w server`
   - **Start Command:** `npm run start -w server`
   - **Health Check Path:** `/ready`
   - **Instances:** `1` (Socket.io rooms are in-process memory)
2. Set `MONGO_URI` and all four `R2_*` secrets.
3. Set a temporary `CLIENT_ORIGIN` (for example, `http://localhost:5173`) so startup validation passes before the frontend exists.
4. Deploy and confirm `GET /ready` returns `200 {"status":"ready"}`.

### 4. Render Frontend (`watch-party-client`)
1. Create the **Static Site** from `render.yaml` (or manually with **Build Command** `npm ci && npm run build -w client`, **Publish Directory** `client/dist`, and a rewrite rule `/*` → `/index.html`).
2. Set the build-time environment variables (no trailing slash, no `/api` suffix):
   - `VITE_API_URL=https://<your-backend>.onrender.com`
   - `VITE_SOCKET_URL=https://<your-backend>.onrender.com`
   - `VITE_STORAGE_DRIVER=r2`
   - `VITE_MAX_UPLOAD_MB=2048`
3. Deploy and copy the resulting frontend origin (`https://<your-frontend>.onrender.com`).

### 5. Finalize Origins & Redeploy Backend
1. Update `CLIENT_ORIGIN` on `watch-party-api` to `https://<your-frontend>.onrender.com` (the first entry in `CLIENT_ORIGIN` is used to build room share links).
2. Update `AllowedOrigins` in the R2 bucket CORS policy to include `https://<your-frontend>.onrender.com`.
3. Trigger a manual redeploy of `watch-party-api` so the updated `CLIENT_ORIGIN` takes effect.

### 6. Smoke Test
1. `GET https://<your-backend>.onrender.com/health` → `200 {"status":"ok","mongo":"connected"}`.
2. `GET https://<your-backend>.onrender.com/ready` → `200 {"status":"ready"}`.
3. Open the frontend URL, create a room, and confirm the share link uses `https://<your-frontend>.onrender.com/room/...`.
4. Upload an `.mp4` file, open the share link in a second browser/incognito window, click **Click to join**, and verify play/pause/seek stay in sync.

---

## Local Production Verification

Run from the repository root:

```sh
npm ci --include=dev
npm run build -w server
npm run test:production -w server
```

The smoke test starts the bundled server (`server/dist/index.js`, built with `esbuild` as a single Node ESM file with external npm packages) with `NODE_ENV=production`, temporary MongoDB, and an isolated uploads folder. It checks `/health` and `/ready`, creates a room, and joins as host over WebSocket.

---

## Rollback

1. In Render, open the **Events** tab for `watch-party-api` (or `watch-party-client`) and click **Rollback to this deploy** on the last known good build.
2. If an environment variable change caused startup failure, revert the variable in **Environment** and redeploy.
3. Because `shared/events.ts` and the `Room` schema are backwards-compatible across deploys, rolling back the service does not require database migration.

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| CORS error on API or R2 requests | `CLIENT_ORIGIN` or R2 `AllowedOrigins` does not match the exact frontend origin (scheme + host, no trailing slash) | Set `CLIENT_ORIGIN` on Render and `AllowedOrigins` in R2 CORS to `https://<your-frontend>.onrender.com`, then redeploy backend |
| `403` on video playback after URL expiry | Signed R2 playback URL exceeded `SIGNED_URL_TTL_SECONDS` (default `21600` = 6 hours) | Refresh the room or re-fetch room playback state to obtain a fresh presigned URL |
| `ETag` missing on multipart upload | R2 CORS `ExposeHeaders` does not include `ETag` | Ensure `ETag` is listed under `ExposeHeaders` in R2 CORS ([docs/r2-cors.json](r2-cors.json)) |
| WebSocket not connecting | `VITE_SOCKET_URL` is wrong, has a trailing slash, or `CLIENT_ORIGIN` rejects the Socket.io handshake | Set `VITE_SOCKET_URL` to `https://<your-backend>.onrender.com` (rebuild frontend) and verify `CLIENT_ORIGIN` on backend |
| `localhost` in the room share link | `CLIENT_ORIGIN` on the backend still starts with `http://localhost:5173` | Put `https://<your-frontend>.onrender.com` first in `CLIENT_ORIGIN` on Render and redeploy the backend |
