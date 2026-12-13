# Render backend

Create a Node web service with the repository root as the working directory.
Leave **Root Directory** blank so npm can use the workspace lockfile and TypeScript can read `shared/`.

| Setting | Value |
| --- | --- |
| Build Command | `npm ci --include=dev && npm run build -w server` |
| Start Command | `npm run start -w server` |
| Health Check Path | `/ready` |
| Instances | 1 |

Set `NODE_ENV=production` and provide the settings from [server/.env.example](../server/.env.example)
through Render's environment. Render supplies `PORT`. Set `MONGO_URI` to the deployment
database and `CLIENT_ORIGIN` to the frontend origin. For local playback, mount a persistent
disk at `/var/data`, set `UPLOAD_DIR=/var/data/uploads` and use `STORAGE_DRIVER=local`.
Set `VITE_STORAGE_DRIVER=local` in the frontend build as well.

The build needs development dependencies for TypeScript and `tsc-alias`.
TypeScript preserves the server and shared directory structure. npm's `postbuild`
rewrites aliases and adds the explicit JavaScript paths required by Node ESM.
It also generates `server/dist/index.js` to load `dist/server/src/index.js`.
Keep the entire `server/dist` directory together.

## Local verification

Run from the repository root.

```sh
npm ci --include=dev
npm run build -w server
npm run test:production -w server
```

The smoke test starts the compiled server with `NODE_ENV=production`, temporary MongoDB
and an isolated uploads folder. It checks both probes, creates a room and joins as host
over WebSocket. The first run may download a MongoDB binary.

To run against a configured test database, export the server environment variables
before running `npm run start -w server`. The compiled config resolves its relative
`.env` path inside `dist`, so it won't automatically load `server/.env`.
