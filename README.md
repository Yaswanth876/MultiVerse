# Watch Party

Real-time synchronized `.mp4` video rooms. A host creates a room, uploads a video, shares `/room/:roomId`, and guests watch in sync.

## Local Setup

### Prerequisites
- Node.js `22.12.0` (or Node 22+)
- MongoDB running locally (or a MongoDB Atlas `mongodb+srv://` URI)
- Optional for R2 testing: a Cloudflare R2 bucket and API token

### 1. Install dependencies
From the repository root:

```sh
npm ci
```

### 2. Configure environment variables
Copy the example files and fill in your values:

```sh
cp server/.env.example server/.env
cp client/.env.example client/.env
```

- For local disk uploads, keep `STORAGE_DRIVER=local` in `server/.env` and set `VITE_STORAGE_DRIVER=local` in `client/.env`.
- For Cloudflare R2 uploads, set `STORAGE_DRIVER=r2` and `R2_*` in `server/.env`, set `VITE_STORAGE_DRIVER=r2` in `client/.env`, and apply [docs/r2-cors.json](docs/r2-cors.json) to your bucket.
- Never include a trailing slash or `/api` suffix in `VITE_API_URL` or `VITE_SOCKET_URL`.

### 3. Run in development
In two terminals from the repository root:

```sh
npm run dev -w server
npm run dev -w client
```

- Server: `http://localhost:5000`
- Client: `http://localhost:5173`

## Verification Commands

```sh
npm run typecheck
npm test
npm run build -w server
npm run build -w client
```

## Documentation
- [Architecture](docs/ARCHITECTURE.md)
- [Deployment Guide (Atlas + R2 + Render)](docs/DEPLOYMENT.md)
- [R2 CORS Policy](docs/r2-cors.json)
