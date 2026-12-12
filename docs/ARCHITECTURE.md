# Architecture

## Overview
Client (React) <-> REST (Express) for room creation, upload, video streaming.
Client (React) <-> Socket.io for playback sync.
Both read/write Room documents in MongoDB.

## Principles
- Server is the source of truth for playback state.
- Host-only control for the MVP. Guests only receive events.
- A room's identity on the client is a `clientId` (uuid in localStorage). The host is
  whoever's clientId matches Room.hostId.

## Playback state model
Stored as a snapshot, not a running clock:
  { isPlaying, currentTime, updatedAt }
Position at time `now`:
  isPlaying ? currentTime + (now - updatedAt) / 1000 : currentTime
Always compute this on the server when a client joins.

## Sync algorithm
1. Host plays/pauses/seeks -> emits event with its currentTime.
2. Server verifies host, updates snapshot (updatedAt = Date.now()), broadcasts to others.
3. Guests apply the event with `isRemoteUpdate` guard so their own video events do not
   re-emit (echo loop prevention).
4. Late joiner: server replies with `room-state` containing computed current time.
5. Drift correction: host emits `player-sync` every 5s. A guest seeks only if
   |guestTime - hostTime| > 0.5s.
6. Autoplay policy: guests see a "Click to join" overlay; the click unlocks play().

## Range streaming
Parse `Range: bytes=start-end`. Respond 206 with Content-Range, Accept-Ranges: bytes,
Content-Length = end - start + 1. Open-ended ranges (bytes=N-) end at size-1.
Invalid or out-of-bounds range -> 416. Parsing lives in services/range.ts (pure, tested).

## Known limitations (MVP)
- Local-disk uploads: needs a persistent disk on the host.
- Single server instance: Socket.io rooms are in-process memory.
  Scaling out requires the Socket.io Redis adapter.
