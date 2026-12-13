const NICKNAME_KEY = "multiverse_nickname";
export const MAX_NICKNAME_LENGTH = 24;

export function normalizeNickname(input: string): string {
  const clean = input.replace(/\s+/gu, " ").trim();
  return Array.from(clean).slice(0, MAX_NICKNAME_LENGTH).join("").trimEnd();
}

export function getStoredNickname(): string | null {
  const raw = window.localStorage.getItem(NICKNAME_KEY);
  if (!raw) return null;
  const normalized = normalizeNickname(raw);
  return normalized.length >= 1 ? normalized : null;
}

export function saveNickname(input: string): string {
  const normalized = normalizeNickname(input);
  if (!normalized) {
    throw new Error("Nickname must be 1 to 24 characters.");
  }
  window.localStorage.setItem(NICKNAME_KEY, normalized);
  return normalized;
}
