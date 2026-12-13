# MultiVerse

Watch videos in sync with friends. Create a universe, share the link, press play together.

**Live demo:** https://multi-verse.onrender.com
**API:** https://multiverse-d0gw.onrender.com/health

> The demo runs on free hosting. The first request after a period of inactivity can take up to a minute while the server wakes up.

![MultiVerse demo](docs/demo.gif)

## What it does

A host creates a room (a "universe"), uploads an MP4, and shares the room link. Guests join from any device and watch in sync. The host controls playback and everyone follows.

- Room creation with a shareable link
- Large video upload (up to 2 GB) straight to Cloudflare R2 using multipart presigned URLs
- Seekable playback served from R2 with HTTP range requests
- Real-time play, pause and seek sync across all viewers (Socket.io)
- Host-only controls, enforced on the server
- Late joiners start at the correct position
- Nicknames and a live viewers list
- Fullscreen for every viewer
- Leave universe, and an end-party action that deletes the room and its video

## Architecture

```mermaid
flowchart TD
    H[Host browser] --> C[React client]
    G[Guest browsers] --> C
    C -->|REST| S[Express API on Render]
    C <-->|WebSocket| IO[Socket.io]
    C -->|Multipart PUT with presigned URLs| R2[(Cloudflare R2)]
    C -->|GET video via signed URL redirect| R2
    S --> M[(MongoDB Atlas)]
    IO --> S
    S -->|Create and sign uploads, delete objects| R2
```

| Layer | Responsibility |
|---|---|
| Client | UI, video player, socket hook, direct-to-R2 upload |
| REST API | Rooms, upload orchestration, signed playback redirects |
| Socket.io | Playback sync, presence, viewers list, end party |
| MongoDB | Room metadata and a playback snapshot |
| Cloudflare R2 | Video storage |
| `shared/` | Event types and zod schemas used by both sides |

## Design decisions

**The server owns playback state.** The server stores a snapshot `{ isPlaying, currentTime, updatedAt }`. A late joiner gets the position computed as `currentTime + (now - updatedAt) / 1000` while playing, so no client's clock is trusted.

**Host-only control is enforced on the server.** The UI hides controls from guests, but every play, pause and seek event is checked against the room's host before it is applied or broadcast.

**Echo-loop prevention.** Applying a remote play, pause or seek fires the video element's own events. A guard in the socket hook stops those from being sent back to the server.

**Large uploads never pass through the API.** The server starts an R2 multipart upload and signs one URL per part. The browser uploads parts directly to R2 with retries, then the server completes and validates the object (size and MP4 header). This keeps a multi-gigabyte file off a small free-tier server.

**Seeking works because R2 serves range requests.** The video route redirects to a short-lived signed URL, and the browser requests byte ranges directly from R2.

**Viewer privacy.** The viewers list uses random per-connection IDs. The browser identifier that proves host ownership is never sent to other clients.

**One bundled server file.** The server is bundled with esbuild so ES module imports and the `@shared` alias resolve at runtime, which `tsc` alone does not do.

## Tech stack

| Area | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, Socket.io client |
| Backend | Node.js, Express, TypeScript, Socket.io, Mongoose, zod |
| Storage | Cloudflare R2 (S3 compatible) |
| Database | MongoDB Atlas |
| Tooling | npm workspaces, esbuild, Node test runner, Playwright |
| Hosting | Render (API and static site) |

## Project structure

```text
client/    React app
server/    Express API and Socket.io server
shared/    Shared event contract and types
docs/      Architecture, phases, progress log, deployment guide
e2e/       Playwright tests
```

## Run locally

Requirements: Node 22.12 or newer, and MongoDB (local or Atlas).

```bash
git clone https://github.com/Yaswanth876/MultiVerse.git
cd MultiVerse
npm ci

cp server/.env.example server/.env
cp client/.env.example client/.env
# edit both files (see Configuration)

npm run dev -w server   # http://localhost:5000
npm run dev -w client   # http://localhost:5173
```

To test host and guest on one machine, open the second user in an incognito window or a different browser profile. Normal tabs share one browser identity, so both would be the host.

For local development you can set `STORAGE_DRIVER=local` to store videos on disk instead of R2.

## Configuration

Server variables are validated at startup and the server refuses to boot with a clear message if one is missing.

| Variable | Purpose |
|---|---|
| `MONGO_URI` | MongoDB connection string |
| `CLIENT_ORIGIN` | Allowed frontend origin(s), comma separated, no trailing slash |
| `STORAGE_DRIVER` | `local` or `r2` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Required when the driver is `r2` |
| `MAX_UPLOAD_MB` | Upload size limit |
| `SIGNED_URL_TTL_SECONDS` | Lifetime of playback URLs (use a long value so movies don't expire mid-playback) |

Client variables: `VITE_API_URL`, `VITE_SOCKET_URL`, `VITE_STORAGE_DRIVER`, `VITE_MAX_UPLOAD_MB`. Vite embeds these at build time, so rebuild after changing them.

## Testing

```bash
npm run typecheck
npm test
npm run build
```

Server tests cover room APIs, range parsing, upload validation, and socket flows (host-only enforcement, sync events, late join, presence). Playwright tests exercise host and guest sync in two isolated browser contexts.

## Deployment

The app runs on Render (API web service and static site), MongoDB Atlas, and Cloudflare R2. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the exact settings, the deploy order, the R2 CORS policy, and a troubleshooting table.

## Known limitations

- **Single server instance.** Socket rooms and presence live in process memory. Running multiple instances would need the Socket.io Redis adapter.
- **Lightweight identity.** The host is whoever holds the browser identifier created for the room. There are no accounts, and clearing browser storage loses host access. A signed host token or real authentication would be the next step.
- **Free-tier behavior.** The API sleeps after inactivity, so the first load is slow and sockets reconnect after a restart.
- **Codec support.** Playback depends on the browser. Some phone videos use HEVC, which many browsers can't play. Convert with `ffmpeg -i in.mp4 -c:v libx264 -c:a aac -movflags +faststart out.mp4`.
- **MP4 only.** Uploads are limited to MP4 files.
- **Drift correction.** <!-- Edit to match reality: either "A periodic host heartbeat corrects drift above 0.5 s" or "Continuous drift correction is not implemented yet; sync is event-based." -->
- **Abuse protection.** <!-- Edit to match reality: describe the rate limiting that is actually deployed, or list it as not implemented. -->
- **iPhone Safari fullscreen** may show native video controls, which can cause a brief local desync that sync correction resolves.

## Roadmap

- Auto-generated subtitles with Whisper as a separate service
- Live chat and reactions
- Redis adapter for horizontal scaling
- Signed host tokens
- Stable end-to-end test suite in CI

## License

Add a license of your choice (MIT is common for portfolio projects).