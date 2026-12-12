import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { RoomDTO } from "@shared/types";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { ApiError, getRoom, getVideoUrl, uploadVideo } from "../lib/api";
import { getClientId } from "../lib/clientId";

export function RoomPage() {
  const { roomId = "" } = useParams<{ roomId: string }>();
  const clientId = useMemo(() => getClientId(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [room, setRoom] = useState<RoomDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [hasJoined, setHasJoined] = useState(false);
  const [copied, setCopied] = useState(false);

  const {
    connected,
    isHost,
    viewerCount,
    roomError,
    roomState,
    videoVersion,
    isRemoteUpdateRef,
    emitPlay,
    emitPause,
    emitSeek,
    syncVideoToState,
  } = useRoomSocket({
    roomId,
    clientId,
    videoRef,
    hasJoined,
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    getRoom(roomId)
      .then((data) => {
        if (!active) return;
        setRoom(data);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          setLoadError("Room not found.");
        } else {
          setLoadError(err instanceof Error ? err.message : "Failed to load room.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [roomId]);

  const hasVideo = Boolean(room?.hasVideo || roomState?.hasVideo);
  const videoSrc = hasVideo ? `${getVideoUrl(roomId)}?v=${videoVersion}` : undefined;

  async function handleCopyLink(): Promise<void> {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setUploadError(null);
    try {
      await uploadVideo(roomId, clientId, selectedFile);
      setRoom((prev) => (prev ? { ...prev, hasVideo: true } : prev));
      setSelectedFile(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function handleJoinPlayback(): void {
    setHasJoined(true);
    if (roomState) {
      syncVideoToState(roomState);
    }
  }

  function handleLoadedMetadata(): void {
    if (hasJoined && roomState) {
      syncVideoToState(roomState);
    }
  }

  function handleVideoPlay(): void {
    if (!isHost || isRemoteUpdateRef.current || !videoRef.current) return;
    emitPlay(videoRef.current.currentTime);
  }

  function handleVideoPause(): void {
    if (!isHost || isRemoteUpdateRef.current || !videoRef.current) return;
    emitPause(videoRef.current.currentTime);
  }

  function handleVideoSeeked(): void {
    if (!isHost || isRemoteUpdateRef.current || !videoRef.current) return;
    emitSeek(videoRef.current.currentTime);
  }

  if (loading) {
    return (
      <main className="grid min-h-dvh place-items-center bg-stone-950 px-6 text-stone-300">
        <p>Loading room...</p>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="grid min-h-dvh place-items-center bg-stone-950 px-6 text-stone-100">
        <div className="max-w-md rounded-2xl border border-stone-800 bg-stone-900/70 p-8 text-center">
          <h1 className="text-2xl font-bold text-stone-100">{loadError}</h1>
          <p className="mt-2 text-sm text-stone-400">
            Check the link or create a new Watch Party room.
          </p>
          <Link
            to="/"
            className="mt-6 inline-block rounded-xl bg-amber-300 px-5 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-200"
          >
            Back to Home
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-stone-950 px-4 py-6 text-stone-100 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-800 pb-4">
          <div className="flex items-center gap-3">
            <Link to="/" className="text-xl font-bold tracking-tight text-stone-100">
              Watch <span className="text-amber-300">Party</span>
            </Link>
            <span className="rounded-full border border-stone-700 bg-stone-900 px-3 py-1 text-xs font-medium text-stone-300">
              {isHost ? "Host" : "Guest"}
            </span>
            <span className="rounded-full border border-stone-800 bg-stone-900 px-3 py-1 text-xs text-stone-300">
              {viewerCount} {viewerCount === 1 ? "viewer" : "viewers"}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 text-xs ${
                connected
                  ? "bg-emerald-950/70 text-emerald-300 border border-emerald-700/40"
                  : "bg-stone-900 text-stone-400 border border-stone-800"
              }`}
            >
              {connected ? "Connected" : "Connecting..."}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyLink()}
            className="cursor-pointer rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
          >
            {copied ? "Copied!" : "Copy room link"}
          </button>
        </header>

        {roomError && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200"
          >
            {roomError.message}
          </div>
        )}

        <section className="relative overflow-hidden rounded-2xl border border-stone-800 bg-black shadow-2xl">
          {hasVideo ? (
            <>
              <video
                ref={videoRef}
                src={videoSrc}
                controls={isHost}
                playsInline
                preload="metadata"
                onLoadedMetadata={handleLoadedMetadata}
                onPlay={handleVideoPlay}
                onPause={handleVideoPause}
                onSeeked={handleVideoSeeked}
                className="aspect-video w-full bg-black"
              />
              {!hasJoined && (
                <div className="absolute inset-0 z-10 grid place-items-center bg-stone-950/80 backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={handleJoinPlayback}
                    className="cursor-pointer rounded-2xl bg-amber-300 px-8 py-4 text-base font-bold text-stone-950 shadow-lg transition hover:bg-amber-200"
                  >
                    Click to join
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="grid aspect-video w-full place-items-center bg-stone-900/60 p-8 text-center">
              <div>
                <p className="text-lg font-semibold text-stone-200">No video yet</p>
                <p className="mt-1 text-sm text-stone-400">
                  {isHost
                    ? "Upload an MP4 file below to start the watch party."
                    : "Waiting for the host to upload a video."}
                </p>
              </div>
            </div>
          )}
        </section>

        {!isHost && hasVideo && (
          <p className="text-center text-xs text-stone-400">
            Playback is controlled by the host.
          </p>
        )}

        {isHost && (
          <section className="rounded-2xl border border-stone-800 bg-stone-900/60 p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
              {hasVideo ? "Replace Video (MP4)" : "Upload Video (MP4)"}
            </h2>
            <form
              onSubmit={(e) => void handleUpload(e)}
              className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <input
                type="file"
                accept="video/mp4,.mp4"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-stone-300 file:mr-4 file:cursor-pointer file:rounded-lg file:border-0 file:bg-stone-800 file:px-4 file:py-2 file:text-sm file:font-medium file:text-stone-100 hover:file:bg-stone-700"
              />
              <button
                type="submit"
                disabled={!selectedFile || uploading}
                className="shrink-0 cursor-pointer rounded-xl bg-amber-300 px-5 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {uploading ? "Uploading..." : "Upload MP4"}
              </button>
            </form>
            {uploadError && (
              <p role="alert" className="mt-3 text-sm text-red-300">
                {uploadError}
              </p>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
