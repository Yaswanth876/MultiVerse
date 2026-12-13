import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

interface WebkitFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface WebkitFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
}

interface UseFullscreenOptions {
  wrapperRef: RefObject<HTMLElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  disabled?: boolean;
}

export interface UseFullscreenResult {
  isFullscreen: boolean;
  controlsVisible: boolean;
  fullscreenError: string | null;
  toggleFullscreen: () => Promise<void>;
  notifyActivity: () => void;
}

const IDLE_HIDE_MS = 3000;

function getFullscreenElement(): Element | null {
  const doc = document as WebkitFullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function useFullscreen({
  wrapperRef,
  videoRef,
  disabled = false,
}: UseFullscreenOptions): UseFullscreenResult {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(getFullscreenElement()));
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const idleTimerRef = useRef<number | null>(null);

  const clearIdleTimer = useCallback((): void => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback((): void => {
    clearIdleTimer();
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
      idleTimerRef.current = null;
    }, IDLE_HIDE_MS);
  }, [clearIdleTimer]);

  const notifyActivity = useCallback((): void => {
    setControlsVisible(true);
    if (getFullscreenElement() !== null) {
      scheduleHide();
    }
  }, [scheduleHide]);

  useEffect(() => {
    const syncState = (): void => {
      const wrapper = wrapperRef.current;
      const active = getFullscreenElement();
      const next = Boolean(active && (!wrapper || active === wrapper));
      setIsFullscreen(next);
      setControlsVisible(true);
      if (next) {
        scheduleHide();
      } else {
        clearIdleTimer();
      }
    };

    document.addEventListener("fullscreenchange", syncState);
    document.addEventListener("webkitfullscreenchange", syncState);
    return () => {
      clearIdleTimer();
      document.removeEventListener("fullscreenchange", syncState);
      document.removeEventListener("webkitfullscreenchange", syncState);
    };
  }, [wrapperRef, clearIdleTimer, scheduleHide]);

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    const wrapper = wrapperRef.current as WebkitFullscreenElement | null;
    const doc = document as WebkitFullscreenDocument;
    setFullscreenError(null);

    try {
      if (getFullscreenElement()) {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
        return;
      }

      if (wrapper?.requestFullscreen) {
        await wrapper.requestFullscreen();
        return;
      }

      if (wrapper?.webkitRequestFullscreen) {
        await wrapper.webkitRequestFullscreen();
        return;
      }

      const video = videoRef.current as WebkitVideoElement | null;
      if (video?.webkitEnterFullscreen) {
        // iPhone Safari only allows native <video> fullscreen, which exposes native controls;
        // existing periodic sync correction will reconcile any local playback changes.
        video.webkitEnterFullscreen();
        return;
      }

      setFullscreenError("Fullscreen is not supported in this browser.");
    } catch {
      setFullscreenError("Fullscreen was blocked by browser policy or permissions.");
    }
  }, [wrapperRef, videoRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (disabled) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() !== "f") return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      void toggleFullscreen();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disabled, toggleFullscreen]);

  return {
    isFullscreen,
    controlsVisible,
    fullscreenError,
    toggleFullscreen,
    notifyActivity,
  };
}
