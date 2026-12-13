import { Brand, Icon } from "../components/Brand";
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import type { CreateRoomResponse } from "@shared/types";
import { NicknameModal } from "../components/NicknameModal";
import { createRoom } from "../lib/api";
import { getClientId } from "../lib/clientId";
import { getStoredNickname, saveNickname } from "../lib/nickname";

export function HomePage(): ReactElement {
  const navigate = useNavigate();
  const [nickname, setNickname] = useState<string | null>(() => getStoredNickname());
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdRoom, setCreatedRoom] = useState<CreateRoomResponse | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleCreateRoom(): Promise<void> {
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const clientId = getClientId();
      const room = await createRoom(clientId);
      setCreatedRoom(room);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/\broom\b/gi, "universe") : "Could not create a universe.");
    } finally {
      setCreating(false);
    }
  }

  async function handleCopyLink(): Promise<void> {
    if (!createdRoom) return;
    const shareUrl = `${window.location.origin}/room/${createdRoom.roomId}`;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const shareUrl = createdRoom ? `${window.location.origin}/room/${createdRoom.roomId}` : "";

  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden">
      <svg className="home-art -z-10" viewBox="0 0 900 900" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="0.85" transform="rotate(-36 450 450)">
          {Array.from({ length: 42 }, (_, i) => (
            <ellipse key={i} cx="450" cy={340 + i * 5} rx={374 - i * 1.6} ry={215 + i * 1.65}
              transform={`rotate(${i * 1.6 - 33} 450 450)`} opacity={0.35 + i * 0.011} />
          ))}
          <ellipse cx="450" cy="450" rx="444" ry="312" />
          <ellipse cx="450" cy="450" rx="472" ry="338" strokeDasharray="3 7" />
          <g fill="var(--accent-strong)" stroke="none">
            <circle cx="6" cy="450" r="5" />
            <circle cx="450" cy="138" r="4" />
          </g>
        </g>
      </svg>
      {!nickname && (
        <NicknameModal
          initialValue=""
          onSave={(name) => setNickname(saveNickname(name))}
        />
      )}
      <header className="mx-auto flex w-[88%] max-w-7xl items-center justify-between py-7">
        <Brand />
        {nickname && (
          <span className="flex min-w-0 items-center gap-2 pl-5 text-sm">
            <span className="avatar">{Array.from(nickname)[0]}</span>
            <span className="truncate">{nickname}</span>
          </span>
        )}
      </header>
      <div className="mx-auto flex w-[88%] max-w-7xl flex-1 flex-col items-start justify-center pt-12 pb-[16vh] max-sm:justify-start max-sm:pt-[12vh]">
        <h1 className="text-[clamp(2.65rem,5.6vw,5.75rem)] leading-[1.04] tracking-[-0.06em]">
          Watch together,<br /> across every universe.
        </h1>
        <p className="mt-6 max-w-md text-base leading-relaxed text-muted sm:text-lg">
          Upload an MP4, share the link, and watch in sync.
        </p>
        <button type="button" onClick={() => void handleCreateRoom()} disabled={creating}
          className="btn primary mt-9">
          <Icon name="plus" /> {creating ? "Creating universe…" : "Create a universe"}
        </button>
        {error && <p role="alert" className="notice mt-4">{error}</p>}
        {createdRoom && (
          <div className="panel mt-6 w-full max-w-lg space-y-4 p-5">
            <label htmlFor="universe-link" className="block text-sm font-semibold">Universe link</label>
            <div className="flex gap-2">
              <input id="universe-link" type="text" readOnly value={shareUrl} className="field flex-1 text-sm" />
              <button type="button" onClick={() => void handleCopyLink()} className="btn">
                <Icon name="copy" /> {copied ? "Copied!" : "Copy"}
              </button>
            </div>
            <button type="button" onClick={() => navigate(`/room/${createdRoom.roomId}`)} className="btn primary w-full">
              Enter universe
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
