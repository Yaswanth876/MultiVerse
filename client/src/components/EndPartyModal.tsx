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
      className="modal"
    >
      <div className="panel w-full max-w-md p-6 sm:p-8">
        <h2 id="end-party-title" className="text-2xl">
          Collapse universe?
        </h2>
        <p className="mt-2 text-sm text-ink">
          This ends playback for everyone and deletes the universe and its video.
        </p>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="btn"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="btn danger"
          >
            {pending ? "Collapsing…" : "Collapse universe"}
          </button>
        </div>
      </div>
    </div>
  );
}
