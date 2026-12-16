/**
 * Fixed-window counter per key (in memory: the API runs as one process next to its SQLite file).
 * `hit` records one request and says whether it is allowed and, if not, how long until the window resets.
 */
export interface RateDecision {
  allowed: boolean;
  remaining: number;
  /** Seconds until the current window resets (always >= 1). */
  retryAfter: number;
}

export class RateWindow {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  hit(key: string, now: number = Date.now()): RateDecision {
    this.sweep(now);
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    if (entry.count >= this.limit) return { allowed: false, remaining: 0, retryAfter };
    entry.count += 1;
    return { allowed: true, remaining: this.limit - entry.count, retryAfter };
  }

  /** Requests left in the current window without recording one. */
  remaining(key: string, now: number = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) return this.limit;
    return Math.max(0, this.limit - entry.count);
  }

  /** Drops expired windows now and then so the map cannot grow without bound. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }

  get size(): number {
    return this.hits.size;
  }
}
