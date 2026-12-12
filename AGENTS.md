# Watch Party

Real-time synchronized video rooms. A host creates a room, uploads an .mp4, shares
/room/:roomId, and everyone watches in sync.

## Read first
- docs/ARCHITECTURE.md  (design decisions, sync algorithm)
- docs/PHASES.md        (the current task list and acceptance criteria)
- shared/events.ts      (socket contract, the single source of truth)

## Stack
- Client: React + TypeScript + Vite + Tailwind + socket.io-client
- Server: Node + Express + TypeScript + Socket.io + Multer + Mongoose + zod
- DB: MongoDB, database name `video_stream_mvp`

## Structure
/client   React app
/server   Express + Socket.io (routes/ -> services/ -> models/)
/shared   Shared types and zod schemas (imported by both sides)
/docs     Architecture, phases, progress log

## Hard rules
1. Strict TypeScript. No `any`. No `@ts-ignore` without a comment explaining why.
2. Never change shared/events.ts without asking me first. It is the contract.
3. The server is the source of truth for playback state.
4. Validate every REST body and socket payload with zod. Never trust the client.
5. No business logic in route handlers or socket handlers. Put it in server/src/services/.
6. No hardcoded URLs or secrets. Use env vars (see .env.example files).
7. Stream files with fs.createReadStream. Never read a whole video into memory.
8. Only the host may emit play/pause/seek. Enforce this on the server.
9. Do exactly the task requested. No extra features, no auth, no Redis, no refactors
   outside the task scope.

## Workflow for every task (applies to any agent)
1. Restate the task and list the files you will create or change. Wait for my approval.
2. Implement.
3. Write or update tests for logic-heavy code (range parsing, sync math).
4. Run typecheck and tests. Fix failures before reporting.
5. Give me a manual test checklist.
6. Append a short entry to docs/PROGRESS.md.

## Commands
- Server dev:   cd server && npm run dev      (port 5000)
- Client dev:   cd client && npm run dev      (port 5173)
- Typecheck:    npm run typecheck   (in each package)
- Tests:        npm test            (in server)

## Code style
- Small functions, early returns, descriptive names.
- Explicit return types on exported functions.
- Errors: throw typed errors in services, map to HTTP status in one error middleware.
- Comments explain why, not what.

## Multi-agent coordination
- Several different agents may work on this repo. Work only on the branch you were given
  (feat/phase-N-<tool>). Never commit to main.
- Do not edit files outside the scope of the current phase.
- Before starting, read docs/PROGRESS.md. After finishing, append to it and state
  which tool you are (Codex, Copilot, or Antigravity).
- If you find a bug outside your scope, note it in docs/PROGRESS.md under "Open issues"
  instead of fixing it.
