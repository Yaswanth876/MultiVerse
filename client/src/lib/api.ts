import type { CreateRoomResponse, RoomDTO } from "@shared/types";

const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof (data as { error: unknown }).error === "string"
    ) {
      return (data as { error: string }).error;
    }
    if (
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof (data as { message: unknown }).message === "string"
    ) {
      return (data as { message: string }).message;
    }
  } catch {
    // Ignore non-JSON error bodies and fall back to status text.
  }
  return response.statusText || `Request failed (${response.status})`;
}

export async function createRoom(clientId: string): Promise<CreateRoomResponse> {
  const response = await fetch(`${API_URL}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId }),
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }
  return (await response.json()) as CreateRoomResponse;
}

export async function getRoom(roomId: string): Promise<RoomDTO> {
  const response = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(roomId)}`);
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }
  return (await response.json()) as RoomDTO;
}

export async function uploadVideo(
  roomId: string,
  clientId: string,
  file: File,
): Promise<{ hasVideo: boolean }> {
  const body = new FormData();
  body.append("video", file);

  const response = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(roomId)}/upload`, {
    method: "POST",
    headers: { clientId },
    body,
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }
  return (await response.json()) as { hasVideo: boolean };
}

export function getVideoUrl(roomId: string): string {
  return `${API_URL}/api/rooms/${encodeURIComponent(roomId)}/video`;
}
