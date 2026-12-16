import { minutesBetween } from '../common/utils/time';

/** Minutes of an entry: stored value when finished, live elapsed minutes while running. */
export function entryMinutes(e: { startedAt: string; endedAt: string | null; minutes: number }, now: Date = new Date()): number {
  return e.endedAt ? Number(e.minutes) || 0 : minutesBetween(e.startedAt, now);
}
