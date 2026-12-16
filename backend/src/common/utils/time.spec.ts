import {
  addDays, addMonths, isDateString, isValidTimezone, isoWeekday, lastNDays, lastNMonths, localClock, localDate,
  minutesBetween, monthKey, zonedTimeToUtc, localMinutesOfDay, safeTimezone, startOfLocalDay, startOfWeek, toIso, tzOffsetMs,
} from './time';
import { entryMinutes } from '../../time-entries/time-math';

describe('time helpers', () => {
  it('validates time zones', () => {
    expect(isValidTimezone('Europe/Paris')).toBe(true);
    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(isValidTimezone(42)).toBe(false);
    expect(safeTimezone('Mars/Olympus')).toBe('UTC');
    expect(safeTimezone(null)).toBe('UTC');
    expect(safeTimezone('America/New_York')).toBe('America/New_York');
  });

  it('computes the local calendar date of an instant', () => {
    const instant = '2026-03-10T23:30:00.000Z';
    expect(localDate(instant, 'UTC')).toBe('2026-03-10');
    expect(localDate(instant, 'Europe/Paris')).toBe('2026-03-11');
    expect(localDate(instant, 'America/Los_Angeles')).toBe('2026-03-10');
    expect(localDate('2026-03-11T02:00:00.000Z', 'America/New_York')).toBe('2026-03-10');
  });

  it('computes offsets including DST', () => {
    expect(tzOffsetMs(new Date('2026-01-15T12:00:00Z'), 'Europe/Paris')).toBe(3_600_000);
    expect(tzOffsetMs(new Date('2026-07-15T12:00:00Z'), 'Europe/Paris')).toBe(7_200_000);
    expect(tzOffsetMs(new Date('2026-07-15T12:00:00Z'), 'Asia/Kolkata')).toBe(19_800_000);
  });

  it('finds local midnight (DST-safe)', () => {
    expect(startOfLocalDay('2026-07-01', 'UTC').toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(startOfLocalDay('2026-07-01', 'Europe/Paris').toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(startOfLocalDay('2026-01-01', 'America/New_York').toISOString()).toBe('2026-01-01T05:00:00.000Z');
    // US DST starts 2026-03-08: midnight is still EST
    expect(startOfLocalDay('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(startOfLocalDay('2026-03-09', 'America/New_York').toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  it('validates YYYY-MM-DD strings', () => {
    expect(isDateString('2026-02-28')).toBe(true);
    expect(isDateString('2026-02-30')).toBe(false);
    expect(isDateString('2024-02-29')).toBe(true);
    expect(isDateString('2026-2-3')).toBe(false);
    expect(isDateString('2026-02-03T00:00:00Z')).toBe(false);
    expect(isDateString(20260203)).toBe(false);
  });

  it('does calendar arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isoWeekday('2026-12-14')).toBe(1); // Monday
    expect(isoWeekday('2026-12-20')).toBe(7); // Sunday
    expect(startOfWeek('2026-12-20')).toBe('2026-12-14');
    expect(startOfWeek('2026-12-14')).toBe('2026-12-14');
    expect(monthKey('2026-12-14')).toBe('2026-12');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(lastNDays('2026-01-02', 3)).toEqual(['2025-12-31', '2026-01-01', '2026-01-02']);
    expect(lastNMonths('2026-02', 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('builds a local clock for a user', () => {
    const c = localClock('America/Los_Angeles', new Date('2026-12-16T05:00:00Z'));
    expect(c.today).toBe('2026-12-15');
    expect(c.weekStart).toBe('2026-12-14');
    expect(c.month).toBe('2026-12');
    expect(c.startOfToday.toISOString()).toBe('2026-12-15T08:00:00.000Z');
    expect(c.startOfTomorrow.toISOString()).toBe('2026-12-16T08:00:00.000Z');
    expect(localClock('bogus', new Date('2026-12-16T05:00:00Z')).tz).toBe('UTC');
  });

  it('rounds minutes between instants', () => {
    expect(minutesBetween('2026-01-01T10:00:00Z', '2026-01-01T10:00:29Z')).toBe(0);
    expect(minutesBetween('2026-01-01T10:00:00Z', '2026-01-01T10:00:30Z')).toBe(1);
    expect(minutesBetween('2026-01-01T10:00:00Z', '2026-01-01T10:44:31Z')).toBe(45);
    expect(minutesBetween('2026-01-01T10:00:00Z', '2026-01-01T09:00:00Z')).toBe(0);
    expect(toIso(0)).toBe('1970-01-01T00:00:00.000Z');
  });

  it('uses live minutes for running entries', () => {
    const now = new Date('2026-01-01T11:00:00Z');
    expect(entryMinutes({ startedAt: '2026-01-01T10:00:00Z', endedAt: null, minutes: 0 }, now)).toBe(60);
    expect(entryMinutes({ startedAt: '2026-01-01T10:00:00Z', endedAt: '2026-01-01T10:30:00Z', minutes: 30 }, now)).toBe(30);
  });

  it('converts local wall-clock times to UTC across DST changes', () => {
    expect(zonedTimeToUtc('2026-07-01', 9 * 60 + 30, 'Europe/Berlin').toISOString()).toBe('2026-07-01T07:30:00.000Z');
    expect(zonedTimeToUtc('2026-12-01', 9 * 60 + 30, 'Europe/Berlin').toISOString()).toBe('2026-12-01T08:30:00.000Z');
    // US spring-forward day: 10:00 local is already EDT (UTC-4).
    expect(zonedTimeToUtc('2026-03-08', 600, 'America/New_York').toISOString()).toBe('2026-03-08T14:00:00.000Z');
    expect(localMinutesOfDay('2026-12-01T08:30:00.000Z', 'Europe/Berlin')).toBe(570);
  });
});
