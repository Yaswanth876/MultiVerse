const CLIENT_ID_KEY = "watch_party_client_id";

/** Returns the persistent UUID for this browser, creating one if absent. */
export function getClientId(): string {
  const existing = window.localStorage.getItem(CLIENT_ID_KEY);
  if (existing) return existing;

  const created = crypto.randomUUID();
  window.localStorage.setItem(CLIENT_ID_KEY, created);
  return created;
}
