const EVENTS_PER_SECOND = 10;
const REFILL_MS = 1000 / EVENTS_PER_SECOND;

export class PlaybackThrottle {
  private tokens = EVENTS_PER_SECOND;
  private lastRefill: number;

  constructor(private readonly now: () => number = () => performance.now()) {
    this.lastRefill = now();
  }

  take(): boolean {
    const time = this.now();
    const earned = Math.floor((time - this.lastRefill) / REFILL_MS);
    if (earned > 0) {
      this.tokens = Math.min(EVENTS_PER_SECOND, this.tokens + earned);
      this.lastRefill += earned * REFILL_MS;
    }
    if (!this.tokens) return false;
    this.tokens--;
    return true;
  }
}
