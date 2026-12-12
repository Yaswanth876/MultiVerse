# Phases
Mark a phase done only when every acceptance item passes. One phase per agent session.

## Phase 1: Scaffold
- [x] Monorepo: /client, /server, /shared with working TS path alias to shared
- [x] Server: Express, cors, dotenv, GET /health, Mongoose connects to MONGO_URI
- [x] Client: Vite + React + TS + Tailwind renders a page
Accept: both apps start; /health returns 200; Mongo connection logged.

## Phase 2: Room API
- [x] Room model (server/src/models/Room.ts)
- [x] POST /api/rooms -> { roomId, hostId, link }
- [x] GET /api/rooms/:roomId -> metadata, 404 if missing
Accept: curl tests pass; invalid roomId returns 404.

## Phase 3: Upload
- [x] POST /api/rooms/:roomId/upload (Multer, field "video")
- [x] mp4 only, size limit from env, host-only (clientId header must match hostId)
Accept: valid mp4 saved; .txt rejected (400); oversize rejected (413).

## Phase 4: Range streaming
- [x] services/range.ts pure parser + unit tests
- [x] GET /api/rooms/:roomId/video returns 200/206/416/404 correctly
Accept: seeking works in browser; tests cover valid, open-ended, out-of-bounds, malformed.

## Phase 5: Frontend pages
- [ ] Home: create room, copy link
- [ ] Room page: host upload UI, <video> player, "no video yet" state
Accept: link opens in another window; video plays.

## Phase 6: Socket sync
- [x] join-room, player-play, player-pause, player-seek, viewer-count
- [ ] useRoomSocket hook with echo guard
- [x] Host-only enforcement on server
Accept: two windows stay in sync; guest cannot control; no event loops.

## Phase 7: Late join and persistence
- [x] room-state on join using computed time
- [ ] "Click to join" overlay
Accept: refresh mid-video resumes at the correct position.

## Phase 8: Hardening
- [ ] zod validation everywhere, rate limiting, error UI, reconnect handling
- [ ] Drift correction (player-sync)
- [ ] TTL index for old rooms
Accept: edge case checklist in PROGRESS.md passes.

## Phase 9: Deploy
- [ ] Env-based URLs, CORS, persistent disk or R2
Accept: works across two real devices on different networks.
