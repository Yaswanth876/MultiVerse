import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { CreateRoomResponse } from "@shared/types";
import { NicknameModal } from "../components/NicknameModal";
import { createRoom } from "../lib/api";
import { getClientId } from "../lib/clientId";
import { getStoredNickname, saveNickname } from "../lib/nickname";

export function HomePage() {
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
      setError(err instanceof Error ? err.message : "Failed to create room");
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
    <main className="grid min-h-dvh place-items-center bg-stone-950 px-6 py-12 text-stone-100">
      {!nickname && (
        <NicknameModal
          initialValue=""
          onSave={(name) => setNickname(saveNickname(name))}
        />
      )}
      <div className="w-full max-w-lg rounded-2xl border border-stone-800 bg-stone-900/70 p-8 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300/90">
          Watch Party
        </p>
        <h1 className="mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
          Watch <span className="text-amber-300">together</span>
        </h1>
        <p className="mt-3 text-base text-stone-300">
          Create a private screening room, upload an MP4, and keep everyone in sync.
        </p>

        <div className="mt-8">
          <button
            type="button"
            onClick={() => void handleCreateRoom()}
            disabled={creating}
            className="w-full cursor-pointer rounded-xl bg-amber-300 px-5 py-3 text-sm font-semibold text-stone-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {creating ? "Creating room..." : "Create Room"}
          </button>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200"
          >
            {error}
          </p>
        )}

        {createdRoom && (
          <div className="mt-6 space-y-4 rounded-xl border border-stone-800 bg-stone-950/80 p-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Shareable room link
              </p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  aria-label="Room link"
                  className="min-w-0 flex-1 rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-sm text-stone-200 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="shrink-0 cursor-pointer rounded-lg border border-stone-700 bg-stone-800 px-3 py-2 text-sm font-medium text-stone-100 transition hover:bg-stone-700"
                >
                  {copied ? "Copied!" : "Copy link"}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate(`/room/${createdRoom.roomId}`)}
              className="w-full cursor-pointer rounded-lg border border-amber-300/40 bg-amber-300/10 px-4 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-300/20"
            >
              Enter Room
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
