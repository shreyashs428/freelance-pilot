import { describeRecurrence, nextAfter, nextOccurrence, normalizeRecurrence, pinRecurrence } from './recurrence';

describe('recurrence rules', () => {
  it('normalises input with sensible defaults', () => {
    expect(normalizeRecurrence({ freq: 'daily' }, null)).toEqual({ freq: 'daily', interval: 1, weekdays: [], monthDay: null, until: null });
    expect(normalizeRecurrence({ freq: 'weekly', interval: 0, weekdays: [5, 1, 1, 9] }, null)).toMatchObject({ interval: 1, weekdays: [1, 5] });
    expect(normalizeRecurrence({ freq: 'monthly' }, '2026-01-31').monthDay).toBe(31);
    expect(normalizeRecurrence({ freq: 'monthly', monthDay: 15 }, '2026-01-31').monthDay).toBe(15);
    expect(normalizeRecurrence({ freq: 'daily', weekdays: [1], monthDay: 3, until: 'nope' }, '2026-01-01')).toMatchObject({ weekdays: [], monthDay: null, until: null });
    expect(normalizeRecurrence({ freq: 'daily', interval: 9999 }, null).interval).toBe(365);
  });

  it('steps daily, weekly and monthly rules', () => {
    expect(nextAfter(normalizeRecurrence({ freq: 'daily', interval: 3 }, null), '2026-12-30')).toBe('2027-01-02');
    // Weekly on the due date's weekday (2026-12-16 is a Wednesday).
    expect(nextAfter(normalizeRecurrence({ freq: 'weekly' }, null), '2026-12-16')).toBe('2026-12-23');
    // Mon/Thu every week.
    const monThu = normalizeRecurrence({ freq: 'weekly', weekdays: [1, 4] }, null);
    expect(nextAfter(monThu, '2026-12-14')).toBe('2026-12-17');
    expect(nextAfter(monThu, '2026-12-17')).toBe('2026-12-21');
    // Every other week on Monday and Friday, counted from the current occurrence's week.
    const biweekly = normalizeRecurrence({ freq: 'weekly', interval: 2, weekdays: [1, 5] }, null);
    expect(nextAfter(biweekly, '2026-12-14')).toBe('2026-12-18');
    expect(nextAfter(biweekly, '2026-12-18')).toBe('2026-12-28');
  });

  it('clamps monthly rules to short months and keeps the anchor day', () => {
    const rule = normalizeRecurrence({ freq: 'monthly' }, '2026-01-31');
    expect(nextAfter(rule, '2026-01-31')).toBe('2026-02-28');
    expect(nextAfter(rule, '2026-02-28')).toBe('2026-03-31');
    expect(nextAfter(rule, '2027-12-31')).toBe('2028-01-31');
    expect(nextAfter(normalizeRecurrence({ freq: 'monthly', monthDay: 29 }, null), '2028-01-29')).toBe('2028-02-29');
    expect(nextAfter(normalizeRecurrence({ freq: 'monthly', interval: 3 }, '2026-11-15'), '2026-11-15')).toBe('2027-02-15');
  });

  it('skips occurrences already in the past and ends at `until`', () => {
    const daily = normalizeRecurrence({ freq: 'daily' }, null);
    expect(nextOccurrence(daily, '2026-12-01', '2026-12-16')).toBe('2026-12-17');
    expect(nextOccurrence(daily, '2026-12-20', '2026-12-16')).toBe('2026-12-21'); // finished early
    expect(nextOccurrence(daily, null, '2026-12-16')).toBe('2026-12-17'); // no due date: from today
    const weekly = normalizeRecurrence({ freq: 'weekly', weekdays: [1] }, null);
    expect(nextOccurrence(weekly, '2026-11-02', '2026-12-16')).toBe('2026-12-21');
    const limited = normalizeRecurrence({ freq: 'weekly', until: '2026-12-20' }, null);
    expect(nextOccurrence(limited, '2026-12-16', '2026-12-16')).toBeNull();
    expect(nextOccurrence(limited, '2026-12-09', '2026-12-10')).toBe('2026-12-16');
  });

  it('describes rules for people', () => {
    expect(describeRecurrence(normalizeRecurrence({ freq: 'daily' }, null))).toBe('Daily');
    expect(describeRecurrence(normalizeRecurrence({ freq: 'weekly', interval: 2, weekdays: [4, 1] }, null))).toBe('Every 2 weeks on Mon, Thu');
    expect(describeRecurrence(normalizeRecurrence({ freq: 'monthly', until: '2027-06-30' }, '2026-12-01'))).toBe('Monthly on day 1 until 2027-06-30');
  });

  it('pins a monthly rule without a day to its first anchor so short months do not shift it (round 8)', () => {
    const loose = normalizeRecurrence({ freq: 'monthly' }, null);
    // Unpinned, the series slides: Jan 31 → Feb 28 → Mar 28.
    expect(nextAfter(loose, nextAfter(loose, '2027-01-31'))).toBe('2027-03-28');
    const pinned = pinRecurrence(loose, '2027-01-31');
    expect(pinned.monthDay).toBe(31);
    expect(nextAfter(pinned, nextAfter(pinned, '2027-01-31'))).toBe('2027-03-31');
    expect(pinRecurrence(normalizeRecurrence({ freq: 'weekly' }, null), '2027-01-31').weekdays).toEqual([]);
  });
});

