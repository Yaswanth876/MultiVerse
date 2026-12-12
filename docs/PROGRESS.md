# Progress log
Entry format: date, tool, phase, what changed, how it was tested.

## Open issues
- 2026-12-12 | Codex | Chrome cancelled some initial MP4 range requests during loading and refresh. The server logged `ERR_STREAM_PREMATURE_CLOSE` for interrupted responses. Subsequent ranges returned 206 and playback succeeded.
- 2026-12-12 | Codex | In Chrome, starting playback immediately after “Click to join” can suppress the host's play event during the existing 150 ms echo guard. Playback synced when started 250 ms after joining.

## Log

- 2026-12-12 | Codex | Workspace tooling | Installed eight Agent Skills and documented their sources. Validated skill metadata, local entrypoint references, upstream file hashes, and discovery in Codex and Copilot CLI. Antigravity CLI required sign-in. Application checks had no package manifests to run.
- 2026-12-12 | Codex | Phases 1 and 2 | Added npm workspaces, Vite/React/Tailwind, shared imports, Express startup and room services using the existing Room model. Passed typechecks, client build, Vite HTTP and shared schema checks, MongoDB integration tests and curl checks for health, creation, lookup and missing rooms using temporary MongoDB.
- 2026-12-12 | Codex | Phases 3, 4 and 6a | Added host-only MP4 uploads, byte-range streaming, typed Socket.io controls, viewer counts and computed join state. Both typechecks and all five tests passed with temporary MongoDB. Verified a real MP4 upload and Chrome seek to 6 seconds, plus REST and Socket.io through the server entry point. Two-window UI sync awaits client work.
- 2026-12-12 | Antigravity | Phases 5, 6b and 7 (client) | Added `clientId` localStorage helper, typed REST API client, `useRoomSocket` hook with `isRemoteUpdate` echo guard and listener cleanup, `HomePage` (create/copy room link), `RoomPage` (host MP4 upload, no-video state, `<video>` player with host-only controls, and "Click to join" autoplay overlay), and routing in `App.tsx`. Passed `npm run typecheck -w client` and `npm run build -w client`. Two-tab Chrome verification blocked because Chrome remote debugging (`DevToolsActivePort`) is not enabled.

- 2026-12-12 | Copilot | Workspace tooling | Converted the phase and review workspace prompts into explicit-invocation Agent Skills under .agents/skills; retained both source prompts. Structural frontmatter, skill names, descriptions, and body preservation were checked; Copilot CLI discovery and representative invocation require a new session and remain unverified.
- 2026-12-12 | Codex | Upload and socket sync | Added `video-updated`, role-specific playback resets and versioned video URLs for connected hosts and guests. Both typechecks, all six tests and the client build passed. Verified first upload and replacement during playback in separate Chrome sessions with real MP4s.
- 2026-12-12 | Codex | Git setup | Split the initial project history on `feat/phase-6-codex` into focused commits. Verified local environment files, uploads, dependencies and build output are ignored. Both typechecks, all six server tests and the client build passed.
- 2026-12-12 | Copilot | Phase 8 | Added host-only, validated `player-sync` relay without persistence; host heartbeats every five seconds while playing; guest drift correction above 0.5 seconds; and unit/integration coverage. Server tests, workspace typechecks and client build passed.
- 2026-12-12 | Codex | Browser verification on `23721e8` | All 12 room scenarios passed twice in three isolated local Chrome sessions with real MP4s and temporary MongoDB. Guest playback started in 8–9 ms. Late joins and refreshes were within 0.10 s of the other player after clicking “Click to join”. Replacement paused both players at zero. Both typechecks and all seven server tests passed.
