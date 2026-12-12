export interface PlaybackState {
  isPlaying: boolean;
  currentTime: number; // seconds, valid at updatedAt
  updatedAt: number;   // ms epoch
}

export interface RoomDTO {
  roomId: string;
  hasVideo: boolean;
  videoMimeType: string | null;
  playback: PlaybackState;
}

export interface CreateRoomResponse {
  roomId: string;
  hostId: string;
  link: string;
}

/** Position of the video "now", given a stored snapshot. */
export function computeCurrentTime(p: PlaybackState, now: number = Date.now()): number {
  return p.isPlaying ? p.currentTime + (now - p.updatedAt) / 1000 : p.currentTime;
}

export function shouldCorrectDrift(local: number, host: number, threshold: number): boolean {
  return Math.abs(local - host) > threshold;
}
