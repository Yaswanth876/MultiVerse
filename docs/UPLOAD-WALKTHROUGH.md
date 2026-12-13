# Host multipart upload walkthrough

On 2026-12-13, Chrome uploaded a **1 GiB MP4 to Cloudflare R2 in 93.82 seconds**. The browser sent 64 parts directly to storage. The existing API handled upload metadata, signed URLs, completion and verification. It read only the first 4 KiB of the completed video.

## Browser result

The test used a production Vite build, the existing Express and Socket.io server with temporary MongoDB, and the configured R2 test bucket. Playwright drove Google Chrome 159.0.8154.58 with a real file selected from disk. FFprobe identified 23,134 H.264 video frames at 1280 × 720 in the generated test pattern.

| Check | Observed |
| --- | --- |
| File on disk | 1,073,741,824 bytes |
| Successful PUTs | 64 of 64, each 16 MiB |
| Peak simultaneous PUTs | 3 |
| ETags returned | 64 |
| Average rate through completion | 10.91 MiB/s |
| Completion requests | 1 |
| R2 object | 1,073,741,824 bytes, `video/mp4` |
| Room record | Same size, pending upload cleared |
| Cleanup | Deleted the generated object and confirmed a subsequent HEAD returned 404 |

The [transfer report](upload-walkthrough/results.json) includes the local file hashes and observed request counts. Verification compared file sizes and checked the MP4 header. The test did not download the full object for a second hash. R2 playback delivery remains outside this client upload change.

### During transfer

The file picker and submit button stay disabled. The progress bar combines bytes across active parts and finished parts. The speed is the average since the upload started.

![Chrome showing 20% uploaded, 207.6 MiB transferred, 11.5 MiB/s and Cancel](upload-walkthrough/uploading.png)

### After completion

The host sees the uploaded filename and size. The picker resets so another video can be selected.

![Chrome showing the completed 1024 MiB upload](upload-walkthrough/completed.png)

### Validation and cancellation

At 375 × 812, the host could start and cancel using the keyboard. A second browser context joined as a guest and had no upload controls. Cancel stopped three active PUTs, sent one abort and cleared the pending upload without publishing a video. The host could immediately retry.

| Invalid selection | In progress | Canceled |
| --- | --- | --- |
| ![Wrong file extension and disabled upload](upload-walkthrough/validation.png) | ![Progress and Cancel on a narrow screen](upload-walkthrough/mobile.png) | ![Canceled, with Upload MP4 available again](upload-walkthrough/canceled.png) |

### Retry and local storage

For a separate 5,563,062-byte MP4, Playwright returned HTTP 503 on the first PUT. Chrome requested a fresh URL, retried the part and completed against live R2. The uploaded size matched and deletion was verified. A local-mode build also uploaded the smaller file through the original single-request route and loaded its video metadata.

## Repeat the check

1. Match `VITE_STORAGE_DRIVER` and `VITE_MAX_UPLOAD_MB` to the server’s `STORAGE_DRIVER` and `MAX_UPLOAD_MB`. This run used `r2` and `1024` as temporary overrides. Use `local` on both sides for disk uploads. Keep all credentials on the server.
2. Allow the client origin to PUT to the test bucket and expose `ETag` in its CORS policy. Start the API and client. Rebuild or restart Vite after changing its settings.
3. Create a room, enter as the host, and choose an MP4. Verify that a non-MP4 or a file over the configured limit disables upload and shows a warning.
4. Select a valid file and choose **Upload MP4**. In the browser network panel, check that the part PUTs go directly to storage. Keep signed URLs private.
5. Cancel during transfer. Check for one `abort` request and an enabled picker. Start again, let it finish, and check the completion message and stored size.

From the repository root, run `node --import tsx --test client/test/upload.test.ts` for the seven client tests, `npm run typecheck` for both workspaces, `npm test` for the server suite and `npm run build -w client` for the production client.
