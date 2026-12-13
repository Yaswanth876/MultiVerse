import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { RoomDTO } from "@shared/types";
import { Brand, Icon } from "../components/Brand";
import { EndPartyModal } from "../components/EndPartyModal";
import { FullscreenButton } from "../components/FullscreenButton";
import { NicknameModal } from "../components/NicknameModal";
import { VideoUpload } from "../components/VideoUpload";
import { ViewersPanel } from "../components/ViewersPanel";
import { useFullscreen } from "../hooks/useFullscreen";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { ApiError, getRoom, getVideoUrl } from "../lib/api";
import { getClientId } from "../lib/clientId";
import { getStoredNickname, saveNickname } from "../lib/nickname";

export function RoomPage(): ReactElement {
  const navigate = useNavigate();
  const { roomId = "" } = useParams<{ roomId: string }>();
  const clientId = useMemo(() => getClientId(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerWrapperRef = useRef<HTMLElement | null>(null);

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
          setLoadError("Universe not found.");
        } else {
          setLoadError(err instanceof Error ? err.message.replace(/\broom\b/gi, "universe") : "Could not load this universe.");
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
  const modalOpen = !nickname || editingNickname || confirmEndOpen;

  const {
    isFullscreen,
    controlsVisible,
    fullscreenError,
    toggleFullscreen,
    notifyActivity,
  } = useFullscreen({
    wrapperRef: playerWrapperRef,
    videoRef,
    disabled: modalOpen || !hasVideo,
  });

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
    return <main className="grid min-h-dvh place-items-center text-muted" role="status">Loading universe…</main>;
  }

  if (loadError || partyEnded) {
    return (
      <main className="grid min-h-dvh place-items-center px-6">
        <div className="panel max-w-md p-8">
          <Brand />
          <h1 className="mt-8 text-3xl">{loadError || "The host collapsed this universe"}</h1>
          <p className="mt-3 text-muted">
            {loadError ? "Check the link or create a new universe." : "This universe and its video are no longer available."}
          </p>
          <Link to="/" className="btn primary mt-6">Back to home</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh">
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

      <header className="border-b border-line">
        <div className="mx-auto flex h-17 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-8 lg:px-12">
          <Link to="/" className="flex shrink-0 rounded"><Brand /></Link>
          <div className="flex min-w-0 items-center gap-3 text-sm sm:gap-6">
            <span className="flex shrink-0 items-center gap-2 text-muted">
              <Icon name="people" />
              <span>{viewerCount} <span className="max-sm:sr-only">{viewerCount === 1 ? "viewer" : "viewers"}</span></span>
            </span>
            {nickname && (
              <button type="button" onClick={() => setEditingNickname(true)} aria-label={`Edit nickname, ${nickname}`}
                className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg hover:text-accent-strong">
                <span className="avatar max-sm:hidden">{Array.from(nickname)[0]}</span>
                <span className="max-w-40 truncate">{nickname}</span>
                <span className="shrink-0 text-accent-strong"><Icon name="edit" /></span>
              </button>
            )}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-8 lg:px-12 lg:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-2xl">{isHost ? "Host" : "Guest"}</h1>
            <span className="flex items-center gap-2 border-l border-line pl-3 text-sm text-muted" role="status">
              <span className={`size-2 rounded-full ${connected ? "bg-accent-strong" : "bg-muted"}`} />
              {connected ? "Connected" : reconnecting ? "Reconnecting…" : "Connecting…"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:grow max-sm:[&>button]:px-2">
            <button type="button" onClick={() => void handleCopyLink()} className="btn">
              <Icon name="copy" /> {copied ? "Copied!" : "Copy universe link"}
            </button>
            <button type="button" onClick={handleLeave} className="btn">
              <Icon name="leave" /> Leave universe
            </button>
            {isHost && (
              <button type="button" onClick={() => setConfirmEndOpen(true)} disabled={endingParty} className="btn danger">
                Collapse universe
              </button>
            )}
          </div>
        </div>

        {roomError && <p role="alert" className="notice">{roomError.message.replace(/\broom\b/gi, "universe")}</p>}

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="contents lg:block lg:space-y-5">
            <section
              ref={playerWrapperRef}
              onPointerMove={notifyActivity}
              onTouchStart={notifyActivity}
              onDoubleClick={(event) => {
                if (!hasVideo) return;
                if (event.target instanceof Element && event.target.closest("button")) return;
                void toggleFullscreen();
              }}
              className={`panel relative min-w-0 ${isFullscreen ? "flex h-full w-full items-center justify-center rounded-none border-0 bg-bg" : ""}`}
            >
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
                    className={isFullscreen ? "max-h-full w-full" : "aspect-video w-full rounded-xl"}
                  />
                  {!hasJoined && (
                    <div className="absolute inset-0 z-10 grid place-items-center rounded-xl bg-bg/80">
                      <button
                        type="button"
                        onClick={handleJoinPlayback}
                        className="btn primary"
                      >
                        <Icon name="play" /> Click to join
                      </button>
                    </div>
                  )}
                  {isFullscreen && reconnecting && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-xl border border-accent-strong/50 bg-surface/90 px-4 py-2 text-sm text-ink backdrop-blur-sm"
                    >
                      Reconnecting…
                    </div>
                  )}
                  {isFullscreen && (
                    <div className="pointer-events-none absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/85 px-3 py-1.5 text-xs font-medium text-ink backdrop-blur-sm">
                      <Icon name="people" />
                      <span>{viewerCount} {viewerCount === 1 ? "viewer" : "viewers"}</span>
                    </div>
                  )}
                  <FullscreenButton
                    isFullscreen={isFullscreen}
                    visible={controlsVisible}
                    onClick={() => void toggleFullscreen()}
                  />
                </>
              ) : (
                <div className="grid aspect-video min-h-56 w-full place-items-center p-4 text-center">
                  <div>
                    <svg className="mx-auto mb-4 w-24 sm:w-32" viewBox="0 0 128 104" fill="none" aria-hidden="true">
                      <circle cx="54" cy="52" r="47" stroke="var(--accent)" />
                      <circle cx="74" cy="52" r="47" stroke="var(--accent-strong)" opacity=".55" />
                      <path d="M55 37 78 52 55 67Z" fill="var(--accent-strong)" stroke="var(--accent-strong)" strokeWidth="3" strokeLinejoin="round" />
                    </svg>
                    <h2 className="text-2xl">No video yet</h2>
                    <p className="mt-2 text-sm text-muted">
                      {isHost ? "Upload an MP4 below to start watching." : "Waiting for the host to upload a video."}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {fullscreenError && <p role="alert" className="notice">{fullscreenError}</p>}

            {!isHost && hasVideo && (
              <p className="text-sm text-muted">The host controls playback.</p>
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
