import type { ReactElement } from "react";

interface FullscreenButtonProps {
  isFullscreen: boolean;
  visible: boolean;
  onClick: () => void;
}

export function FullscreenButton({
  isFullscreen,
  visible,
  onClick,
}: FullscreenButtonProps): ReactElement {
  const label = isFullscreen ? "Exit fullscreen" : "Enter fullscreen";
  const shown = !isFullscreen || visible;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`absolute right-3 bottom-3 z-20 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line bg-surface/85 text-ink backdrop-blur-sm transition-opacity duration-200 hover:border-accent-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong motion-reduce:transition-none ${
        shown ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      {isFullscreen ? (
        <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M8 3v3a2 2 0 0 1-2 2H3" />
          <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
          <path d="M3 16h3a2 2 0 0 1 2 2v3" />
          <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
        </svg>
      ) : (
        <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 8V5a2 2 0 0 1 2-2h3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
        </svg>
      )}
    </button>
  );
}
