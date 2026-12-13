import { useState, type ReactElement } from "react";
import { Icon } from "./Brand";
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
    <aside className="panel min-w-0 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl">
          Viewers <span className="text-base text-muted">{viewers.length}</span>
        </h2>
        <button
          type="button"
          onClick={() => setOpenMobile((prev) => !prev)}
          aria-expanded={openMobile}
          className="btn lg:hidden"
        >
          {openMobile ? "Hide" : "Show"}
          <span className={openMobile ? "rotate-180" : ""}><Icon name="down" /></span>
        </button>
      </div>

      <ul
        aria-label="Viewers list"
        className={`mt-4 space-y-4 border-t border-line pt-4 ${openMobile ? "block" : "hidden"} lg:block`}
      >
        {viewers.length === 0 ? (
          <li className="text-xs text-muted">No viewers yet</li>
        ) : (
          viewers.map((viewer) => {
            const you = isCurrentViewer(viewer);
            return (
              <li
                key={viewer.viewerId}
                className="flex items-center gap-3 text-sm"
              >
                <span className="avatar" aria-hidden="true">{Array.from(viewer.nickname)[0]}</span>
                <span className="min-w-0 truncate">
                  {viewer.nickname}
                  {you && <span className="ml-1.5 text-muted">(you)</span>}
                </span>
                {viewer.isHost && (
                  <span className="ml-auto shrink-0 rounded-md bg-surface-2 px-2 py-1 text-xs font-medium text-accent-strong">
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
