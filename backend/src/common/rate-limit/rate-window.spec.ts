import { RateWindow } from './rate-window';

describe('RateWindow', () => {
  it('allows up to the limit per key and window, then reports when to retry', () => {
    const w = new RateWindow(2, 60_000);
    expect(w.hit('a', 0)).toEqual({ allowed: true, remaining: 1, retryAfter: 60 });
    expect(w.hit('a', 1_000).allowed).toBe(true);
    expect(w.hit('a', 30_500)).toEqual({ allowed: false, remaining: 0, retryAfter: 30 });
    // Other keys have their own budget.
    expect(w.hit('b', 30_500).allowed).toBe(true);
  });

  it('starts a new window once the old one expires and forgets stale keys', () => {
    const w = new RateWindow(1, 1_000);
    expect(w.hit('a', 0).allowed).toBe(true);
    expect(w.hit('a', 999).allowed).toBe(false);
    expect(w.hit('a', 1_000).allowed).toBe(true);
    w.hit('b', 1_100);
    w.hit('c', 5_000);
    expect(w.size).toBe(1);
  });
});
