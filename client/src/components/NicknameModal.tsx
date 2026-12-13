import { useState, type FormEvent, type ReactElement } from "react";
import { MAX_NICKNAME_LENGTH, normalizeNickname } from "../lib/nickname";

interface NicknameModalProps {
  initialValue: string;
  title?: string;
  submitLabel?: string;
  onSave: (nickname: string) => void;
  onCancel?: () => void;
}

export function NicknameModal({
  initialValue,
  title = "Choose a nickname",
  submitLabel = "Continue",
  onSave,
  onCancel,
}: NicknameModalProps): ReactElement {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const normalized = normalizeNickname(value);
    if (!normalized) {
      setError("Enter a nickname (1 to 24 characters).");
      return;
    }
    setError(null);
    onSave(normalized);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nickname-modal-title"
      className="modal"
    >
      <form
        onSubmit={handleSubmit}
        className="panel w-full max-w-md p-6 sm:p-8"
      >
        <h2 id="nickname-modal-title" className="text-2xl">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted">
          Visible to other viewers (1 to {MAX_NICKNAME_LENGTH} characters).
        </p>

        <label htmlFor="nickname-input" className="sr-only">
          Nickname
        </label>
        <input
          id="nickname-input"
          type="text"
          value={value}
          maxLength={MAX_NICKNAME_LENGTH}
          autoFocus
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder="Your name"
          className="field mt-5 w-full"
        />

        {error && (
          <p role="alert" className="mt-2 text-xs text-ink">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="btn"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            className="btn primary"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
