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
      className="fixed inset-0 z-50 grid place-items-center bg-stone-950/80 px-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-stone-800 bg-stone-900 p-6 shadow-2xl"
      >
        <h2 id="nickname-modal-title" className="text-lg font-bold text-stone-100">
          {title}
        </h2>
        <p className="mt-1 text-xs text-stone-400">
          Shown in the viewers list (1 to {MAX_NICKNAME_LENGTH} characters).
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
          className="mt-4 w-full rounded-xl border border-stone-700 bg-stone-950 px-3.5 py-2.5 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-300 focus:outline-none"
        />

        {error && (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="cursor-pointer rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            className="cursor-pointer rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-200"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
