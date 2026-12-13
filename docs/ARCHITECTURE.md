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

## Socket events

The typed contract and ingress schemas live in `shared/events.ts`.

| Event | Direction | Payload and behavior |
| --- | --- | --- |
| `join-room` | Client to server | `{ roomId, clientId, nickname? }` joins one room per connection. |
| `room-state` | Server to member | Playback snapshot, server time, video availability and the member's role. |
| `player-play`, `player-pause`, `player-seek`, `player-sync` | Host via server to others | `{ currentTime }` in seconds. Heartbeats skip persistence. |
| `video-updated` | Server to room | `{ hasVideo, version }` signals a new video. |
| `update-nickname` | Member to server | `{ nickname }` shares the per-socket playback limit of ten events per second. |
| `viewers` | Server to room | `{ viewers: [{ viewerId, nickname, isHost }] }` is a full snapshot. |
| `viewer-count` | Server to room | `{ count }` matches the snapshot size. |
| `end-party` | Host to server | No arguments. |
| `party-ended` | Server to room | `{ reason: "host-ended" }` precedes disconnection. |
| `room-error` | Server to sender | `{ code, message }` reports invalid input, missing rooms or forbidden actions. |

## Presence

Each room has an in-memory map keyed by socket ID. Values contain only viewerId,
nickname and isHost. Each connection gets a fresh random UUID as its viewerId.
The server keeps client IDs and socket IDs private and compares each member's
client ID with the current Room.hostId before broadcasting after a join, rename
or departure. Switching rooms removes the old entry. Empty maps are discarded
and shutdown clears presence.

Names are trimmed, stripped of control characters and limited to 24 Unicode code
points after whitespace normalization. Empty names become Guest plus four random
digits. Exact duplicates get a suffix such as ` (2)` within the same limit.

## Ending a party

The server checks host membership against MongoDB. Guests receive `NOT_HOST`.
Overlapping host requests share one operation. The server announces
`party-ended`, clears presence, attempts to abort pending uploads and delete the
video through storage, deletes the Room document, then disconnects the room.
Scheduled expiry uses the same deletion function. Missing objects are harmless.
Other storage errors are logged and can leave an orphaned object, since document
deletion proceeds. A concurrent replacement is checked before deleting the document.

Once deleted, `GET /api/rooms/:roomId` returns HTTP 404 and a socket join receives
`room-error` with `ROOM_NOT_FOUND`. Repeated deletion of a missing room is a no-op.
