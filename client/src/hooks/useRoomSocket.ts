import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { io, type Socket } from "socket.io-client";
import { videoUpdatedSchema } from "@shared/events";
import type {
  ClientToServerEvents,
  ErrorPayload,
  PlayerTimePayload,
  RoomStatePayload,
  ServerToClientEvents,
} from "@shared/events";
import { shouldCorrectDrift } from "@shared/types";

const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL ?? "").replace(/\/$/, "");
const PLAYER_SYNC_INTERVAL_MS = 5000;
const DRIFT_THRESHOLD_SECONDS = 0.5;

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface UseRoomSocketOptions {
  roomId: string;
  clientId: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  hasJoined: boolean;
}

export interface UseRoomSocketResult {
  connected: boolean;
  reconnecting: boolean;
  isHost: boolean;
  viewerCount: number;
  roomError: ErrorPayload | null;
  roomState: RoomStatePayload | null;
  videoVersion: number;
  isRemoteUpdateRef: RefObject<boolean>;
  emitPlay: (currentTime: number) => void;
  emitPause: (currentTime: number) => void;
  emitSeek: (currentTime: number) => void;
  syncVideoToState: (state: RoomStatePayload) => void;
}

export function useRoomSocket({
  roomId,
  clientId,
  videoRef,
  hasJoined,
}: UseRoomSocketOptions): UseRoomSocketResult {
  const socketRef = useRef<RoomSocket | null>(null);
  const isRemoteUpdateRef = useRef<boolean>(false);
  const remoteResetTimerRef = useRef<number | null>(null);
  const hasJoinedRef = useRef<boolean>(hasJoined);
  const hasConnectedRef = useRef<boolean>(false);
  const isHostRef = useRef<boolean>(false);
  const isPlayingRef = useRef<boolean>(false);

  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [viewerCount, setViewerCount] = useState(0);
  const [roomError, setRoomError] = useState<ErrorPayload | null>(null);
  const [roomState, setRoomState] = useState<RoomStatePayload | null>(null);
  const [videoVersion, setVideoVersion] = useState(0);

  hasJoinedRef.current = hasJoined;
  isHostRef.current = isHost;
  isPlayingRef.current = Boolean(roomState?.isPlaying);

  const markRemoteUpdate = useCallback(() => {
    isRemoteUpdateRef.current = true;
    if (remoteResetTimerRef.current !== null) {
      window.clearTimeout(remoteResetTimerRef.current);
    }
    // Media events (play/pause/seeked) fire asynchronously after DOM updates.
    remoteResetTimerRef.current = window.setTimeout(() => {
      isRemoteUpdateRef.current = false;
      remoteResetTimerRef.current = null;
    }, 150);
  }, []);

  const applyRemotePlayback = useCallback(
    (targetTime: number, shouldPlay: boolean | null) => {
      const video = videoRef.current;
      if (!video) return;

      markRemoteUpdate();
      if (video.readyState >= 1 && Number.isFinite(targetTime)) {
        if (Math.abs(video.currentTime - targetTime) > 0.15) {
          video.currentTime = Math.max(0, targetTime);
        }
      }

      if (shouldPlay === true) {
        void video.play().catch(() => {
          // Autoplay may be blocked until user clicks "Click to join".
        });
      } else if (shouldPlay === false) {
        video.pause();
      }
    },
    [markRemoteUpdate, videoRef],
  );

  const syncVideoToState = useCallback(
    (state: RoomStatePayload) => {
      const elapsed = state.isPlaying ? Math.max(0, (Date.now() - state.serverTime) / 1000) : 0;
      applyRemotePlayback(state.currentTime + elapsed, state.isPlaying);
    },
    [applyRemotePlayback],
  );

  useEffect(() => {
    const socket: RoomSocket = io(SOCKET_URL, {
      autoConnect: true,
    });
    socketRef.current = socket;

    const handleConnect = (): void => {
      hasConnectedRef.current = true;
      setConnected(true);
      setReconnecting(false);
      setRoomError(null);
      socket.emit("join-room", { roomId, clientId });
    };

    const handleDisconnect = (): void => {
      setConnected(false);
      if (hasConnectedRef.current) {
        setReconnecting(true);
      }
    };

    const handleRoomState = (payload: RoomStatePayload): void => {
      setRoomState(payload);
      setIsHost(payload.isHost);
      if (hasJoinedRef.current) {
        syncVideoToState(payload);
      }
    };

    const handleVideoUpdated = (payload: unknown): void => {
      const parsed = videoUpdatedSchema.safeParse(payload);
      if (!parsed.success) return;
      const { hasVideo, version } = parsed.data;
      setVideoVersion(version);
      setRoomState((prev) => prev && { ...prev, hasVideo });
    };

    const handlePlayerPlay = (payload: PlayerTimePayload): void => {
      setRoomState((prev) =>
        prev
          ? { ...prev, isPlaying: true, currentTime: payload.currentTime, serverTime: Date.now() }
          : prev,
      );
      if (hasJoinedRef.current) {
        applyRemotePlayback(payload.currentTime, true);
      }
    };

    const handlePlayerPause = (payload: PlayerTimePayload): void => {
      setRoomState((prev) =>
        prev
          ? { ...prev, isPlaying: false, currentTime: payload.currentTime, serverTime: Date.now() }
          : prev,
      );
      if (hasJoinedRef.current) {
        applyRemotePlayback(payload.currentTime, false);
      }
    };

    const handlePlayerSeek = (payload: PlayerTimePayload): void => {
      setRoomState((prev) =>
        prev ? { ...prev, currentTime: payload.currentTime, serverTime: Date.now() } : prev,
      );
      if (hasJoinedRef.current) {
        applyRemotePlayback(payload.currentTime, null);
      }
    };

    const handlePlayerSync = (payload: PlayerTimePayload): void => {
      const video = videoRef.current;
      if (
        !hasJoinedRef.current ||
        isHostRef.current ||
        !isPlayingRef.current ||
        !video ||
        video.paused ||
        video.seeking ||
        video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ||
        !shouldCorrectDrift(video.currentTime, payload.currentTime, DRIFT_THRESHOLD_SECONDS)
      ) {
        return;
      }
      applyRemotePlayback(payload.currentTime, null);
    };

    const handleViewerCount = (payload: { count: number }): void => {
      setViewerCount(payload.count);
    };

    const handleRoomError = (payload: ErrorPayload): void => {
      setRoomError(payload);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("room-state", handleRoomState);
    socket.on("video-updated", handleVideoUpdated);
    socket.on("player-play", handlePlayerPlay);
    socket.on("player-pause", handlePlayerPause);
    socket.on("player-seek", handlePlayerSeek);
    socket.on("player-sync", handlePlayerSync);
    socket.on("viewer-count", handleViewerCount);
    socket.on("room-error", handleRoomError);

    return () => {
      if (remoteResetTimerRef.current !== null) {
        window.clearTimeout(remoteResetTimerRef.current);
        remoteResetTimerRef.current = null;
      }
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("room-state", handleRoomState);
      socket.off("video-updated", handleVideoUpdated);
      socket.off("player-play", handlePlayerPlay);
      socket.off("player-pause", handlePlayerPause);
      socket.off("player-seek", handlePlayerSeek);
      socket.off("player-sync", handlePlayerSync);
      socket.off("viewer-count", handleViewerCount);
      socket.off("room-error", handleRoomError);
      hasConnectedRef.current = false;
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId, clientId, applyRemotePlayback, syncVideoToState]);

  useEffect(() => {
    if (!connected || !isHost || !roomState?.isPlaying) return;

    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused || !Number.isFinite(video.currentTime)) return;
      socketRef.current?.emit("player-sync", { currentTime: video.currentTime });
    }, PLAYER_SYNC_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [connected, isHost, roomState?.isPlaying, videoRef]);

  const emitPlay = useCallback(
    (currentTime: number): void => {
      if (!isHost || isRemoteUpdateRef.current) return;
      setRoomState((prev) =>
        prev ? { ...prev, isPlaying: true, currentTime, serverTime: Date.now() } : prev,
      );
      socketRef.current?.emit("player-play", { currentTime });
    },
    [isHost],
  );

  const emitPause = useCallback(
    (currentTime: number): void => {
      if (!isHost || isRemoteUpdateRef.current) return;
      setRoomState((prev) =>
        prev ? { ...prev, isPlaying: false, currentTime, serverTime: Date.now() } : prev,
      );
      socketRef.current?.emit("player-pause", { currentTime });
    },
    [isHost],
  );

  const emitSeek = useCallback(
    (currentTime: number): void => {
      if (!isHost || isRemoteUpdateRef.current) return;
      setRoomState((prev) =>
        prev ? { ...prev, currentTime, serverTime: Date.now() } : prev,
      );
      socketRef.current?.emit("player-seek", { currentTime });
    },
    [isHost],
  );

  return {
    connected,
    reconnecting,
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
  };
}
