import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { RoomDTO } from "@shared/types";
import { EndPartyModal } from "../components/EndPartyModal";
import { NicknameModal } from "../components/NicknameModal";
import { VideoUpload } from "../components/VideoUpload";
import { ViewersPanel } from "../components/ViewersPanel";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { ApiError, getRoom, getVideoUrl } from "../lib/api";
import { getClientId } from "../lib/clientId";
import { getStoredNickname, saveNickname } from "../lib/nickname";

export function RoomPage(): ReactElement {
  const navigate = useNavigate();
  const { roomId = "" } = useParams<{ roomId: string }>();
  const clientId = useMemo(() => getClientId(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [nickname, setNickname] = useState<string | null>(() => getStoredNickname());
  const [editingNickname, setEditingNickname] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);

  const [room, setRoom] = useState<RoomDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [hasJoined, setHasJoined] = useState(false);
  const [copied, setCopied] = useState(false);

  const {
    connected,
    reconnecting,
    isHost,
    viewerCount,
    viewers,
    partyEnded,
    endingParty,
    roomError,
    roomState,
    videoVersion,
    isRemoteUpdateRef,
    emitPlay,
    emitPause,
    emitSeek,
    syncVideoToState,
    updateNickname,
    leaveRoom,
    endParty,
  } = useRoomSocket({
    roomId,
    clientId,
    nickname,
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

  function handleLeave(): void {
    leaveRoom();
    setRoom(null);
    navigate("/");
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

  if (partyEnded) {
    return (
      <main className="grid min-h-dvh place-items-center bg-stone-950 px-6 text-stone-100">
        <div className="max-w-md rounded-2xl border border-stone-800 bg-stone-900/70 p-8 text-center shadow-2xl">
          <h1 className="text-2xl font-bold text-stone-100">The host ended this party</h1>
          <p className="mt-2 text-sm text-stone-400">
            This room and its video are no longer available.
          </p>
          <Link
            to="/"
            className="mt-6 inline-block rounded-xl bg-amber-300 px-5 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-200"
          >
            Back to home
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-stone-950 px-4 py-6 text-stone-100 sm:px-8">
      {!nickname && (
        <NicknameModal
          initialValue={getStoredNickname() ?? ""}
          onSave={(name) => setNickname(saveNickname(name))}
        />
      )}

      {editingNickname && nickname && (
        <NicknameModal
          initialValue={nickname}
          title="Edit nickname"
          submitLabel="Save"
          onSave={(name) => {
            const saved = saveNickname(name);
            setNickname(saved);
            updateNickname(saved);
            setEditingNickname(false);
          }}
          onCancel={() => setEditingNickname(false)}
        />
      )}

      {confirmEndOpen && (
        <EndPartyModal
          pending={endingParty}
          onConfirm={endParty}
          onCancel={() => setConfirmEndOpen(false)}
        />
      )}

      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-800 pb-4">
          <div className="flex flex-wrap items-center gap-3">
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
                  ? "border border-emerald-700/40 bg-emerald-950/70 text-emerald-300"
                  : "border border-stone-800 bg-stone-900 text-stone-400"
              }`}
            >
              {connected ? "Connected" : reconnecting ? "Reconnecting..." : "Connecting..."}
            </span>
            {nickname && (
              <div className="flex items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900 px-3 py-1 text-xs text-stone-300">
                <span className="max-w-[140px] truncate">{nickname}</span>
                <button
                  type="button"
                  onClick={() => setEditingNickname(true)}
                  className="cursor-pointer font-medium text-amber-300 hover:text-amber-200"
                >
                  Edit
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="cursor-pointer rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              {copied ? "Copied!" : "Copy room link"}
            </button>
            <button
              type="button"
              onClick={handleLeave}
              className="cursor-pointer rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              Leave
            </button>
            {isHost && (
              <button
                type="button"
                onClick={() => setConfirmEndOpen(true)}
                disabled={endingParty}
                className="cursor-pointer rounded-lg border border-red-500/40 bg-red-950/60 px-3.5 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-900/70 disabled:cursor-not-allowed disabled:opacity-60"
              >
                End party
              </button>
            )}
          </div>
        </header>

        {reconnecting && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-sm text-amber-200"
          >
            Reconnecting...
          </div>
        )}

        {roomError && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200"
          >
            {roomError.message}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1fr_280px] lg:items-start">
          <div className="space-y-6">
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
              <VideoUpload
                key={roomId}
                roomId={roomId}
                clientId={clientId}
                hasVideo={hasVideo}
                onUploaded={() => setRoom(prev => prev ? { ...prev, hasVideo: true } : prev)}
              />
            )}
          </div>

          <ViewersPanel
            viewers={viewers}
            currentNickname={nickname}
            isHost={isHost}
          />
        </div>
      </div>
    </main>
  );
}
