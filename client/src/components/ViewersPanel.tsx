import { useState, type ReactElement } from "react";
import type { Viewer } from "@shared/events";

interface ViewersPanelProps {
  viewers: readonly Viewer[];
  currentNickname: string | null;
  isHost: boolean;
}

export function ViewersPanel({
  viewers,
  currentNickname,
  isHost,
}: ViewersPanelProps): ReactElement {
  const [openMobile, setOpenMobile] = useState(false);

  const isCurrentViewer = (viewer: Viewer): boolean => {
    if (!currentNickname || viewer.isHost !== isHost) return false;
    return (
      viewer.nickname === currentNickname ||
      viewer.nickname.startsWith(`${currentNickname} (`)
    );
  };

  return (
    <aside className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-100">
          Viewers ({viewers.length})
        </h2>
        <button
          type="button"
          onClick={() => setOpenMobile((prev) => !prev)}
          aria-expanded={openMobile}
          className="cursor-pointer rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-xs text-stone-200 transition hover:bg-stone-700 lg:hidden"
        >
          {openMobile ? "Hide" : "Show"}
        </button>
      </div>

      <ul
        aria-label="Viewers list"
        className={`mt-3 space-y-2 ${openMobile ? "block" : "hidden"} lg:block`}
      >
        {viewers.length === 0 ? (
          <li className="text-xs text-stone-500">No viewers yet</li>
        ) : (
          viewers.map((viewer) => {
            const you = isCurrentViewer(viewer);
            return (
              <li
                key={viewer.viewerId}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-950/60 px-3 py-2 text-xs"
              >
                <span className="min-w-0 truncate text-stone-200">
                  {viewer.nickname}
                  {you && <span className="ml-1.5 text-stone-400">(you)</span>}
                </span>
                {viewer.isHost && (
                  <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-300/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                    Host
                  </span>
                )}
              </li>
            );
          })
        )}
      </ul>
    </aside>
  );
}
