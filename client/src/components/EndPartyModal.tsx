import type { ReactElement } from "react";

interface EndPartyModalProps {
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function EndPartyModal({
  pending,
  onConfirm,
  onCancel,
}: EndPartyModalProps): ReactElement {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-party-title"
      className="fixed inset-0 z-50 grid place-items-center bg-stone-950/80 px-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-2xl border border-stone-800 bg-stone-900 p-6 shadow-2xl">
        <h2 id="end-party-title" className="text-lg font-bold text-stone-100">
          End watch party?
        </h2>
        <p className="mt-2 text-sm text-stone-300">
          This deletes the room and video for everyone.
        </p>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="cursor-pointer rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="cursor-pointer rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Ending..." : "End party"}
          </button>
        </div>
      </div>
    </div>
  );
}
