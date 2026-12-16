import { describeRecurrence, normalizeRecurrence, type RecurrenceInput } from '../tasks/recurrence';
import { buildRow, headerKey, parseDateCell, parseMinutes, parseMoney, parseRecurrence, suggestMapping, unescapeCell } from './import-spec';

describe('import spec', () => {
  it('maps exported headers and common CRM synonyms', () => {
    expect(suggestMapping('prospects', ['Full Name', 'Organization', 'E-mail', 'Deal Value', 'Lead Source', 'Deal stage', 'Close date', 'Random'])).toEqual({
      name: 'Full Name',
      company: 'Organization',
      email: 'E-mail',
      value: 'Deal Value',
      source: 'Lead Source',
      stage: 'Deal stage',
      expectedCloseDate: 'Close date',
    });
    expect(suggestMapping('tasks', ['Title', 'Status', 'Priority', 'Due date', 'Estimate (min)', 'Project', 'Prospect', 'Tags', 'Description'])).toEqual({
      title: 'Title',
      status: 'Status',
      priority: 'Priority',
      dueDate: 'Due date',
      estimateMinutes: 'Estimate (min)',
      project: 'Project',
      prospect: 'Prospect',
      tags: 'Tags',
      description: 'Description',
    });
    expect(headerKey(' Expected-Close Date (UTC) ')).toBe('expected close date utc');
  });

  it('never maps one column to two fields', () => {
    const m = suggestMapping('tasks', ['Name', 'Notes']);
    expect(m).toEqual({ title: 'Name', description: 'Notes' });
  });

  it('parses money in US and European formats', () => {
    expect(parseMoney('$18,000')).toBe(18000);
    expect(parseMoney('18.000,50 €')).toBe(18000.5);
    expect(parseMoney('1,234,567.8')).toBe(1234567.8);
    expect(parseMoney('12,5')).toBe(12.5);
    expect(parseMoney('abc')).toBeNull();
  });

  it('parses dot-grouped thousands and treats accounting brackets as negative (round 8)', () => {
    expect(parseMoney('1.200.000')).toBe(1200000);
    expect(parseMoney('€ 1.250.000')).toBe(1250000);
    expect(parseMoney('1 200 000')).toBe(1200000);
    expect(parseMoney('(1,500.00)')).toBe(-1500);
    expect(parseMoney('-250')).toBe(-250);
    expect(parseMoney('1.5')).toBe(1.5);
    expect(parseMoney('10-20')).toBeNull();
  });

  it('reads a timestamp with a zone as the local day in the user\'s timezone (round 8)', () => {
    expect(parseDateCell('2026-12-16T22:30:00Z', 'Asia/Kolkata')).toBe('2026-12-17');
    expect(parseDateCell('2026-12-17T02:00:00Z', 'America/New_York')).toBe('2026-12-16');
    expect(parseDateCell('2026-12-17T02:00:00+05:30', 'UTC')).toBe('2026-12-16');
    // Without a zone the written day is kept.
    expect(parseDateCell('2026-12-17 02:00', 'America/New_York')).toBe('2026-12-17');
    const headers = ['Title', 'Due'];
    expect(buildRow('tasks', headers, ['Ship', '2026-12-16T23:00:00.000Z'], { title: 'Title', dueDate: 'Due' }, 'Europe/Berlin').data).toEqual({ title: 'Ship', dueDate: '2026-12-17' });
  });

  it('parses dates in several formats and rejects impossible ones', () => {
    expect(parseDateCell('2027-01-12')).toBe('2027-01-12');
    expect(parseDateCell('2027/1/2')).toBe('2027-01-02');
    expect(parseDateCell('12.01.2027')).toBe('2027-01-12');
    expect(parseDateCell('1/12/2027')).toBe('2027-01-12');
    expect(parseDateCell('25/12/2026')).toBe('2026-12-25');
    expect(parseDateCell('2026-12-16T10:00:00Z')).toBe('2026-12-16');
    expect(parseDateCell('2027-02-30')).toBeNull();
    expect(parseDateCell('soon')).toBeNull();
  });

  it('builds a prospect row with enum aliases, tags, percent and warnings', () => {
    const headers = ['Name', 'Stage', 'Source', 'Value', 'Probability', 'Tags', 'Close'];
    const mapping = { name: 'Name', stage: 'Stage', source: 'Source', value: 'Value', probability: 'Probability', tags: 'Tags', expectedCloseDate: 'Close' };
    const r = buildRow('prospects', headers, ['Ada', 'Proposal sent', 'Cold email', '$9,500', '0.6', 'SaaS; Priority', 'next week'], mapping);
    expect(r.data).toEqual({ name: 'Ada', stage: 'proposal', source: 'cold_outreach', value: 9500, probability: 60, tags: ['saas', 'priority'] });
    expect(r.warnings).toEqual(['Expected close date “next week” is not a date; left empty']);
    expect(r.errors).toEqual([]);
    expect(buildRow('prospects', headers, ['', 'won', '', '', '', '', ''], mapping).errors).toEqual(['Name is required']);
    expect(buildRow('prospects', headers, ['B', 'zombie', '', '', '45%', '', ''], mapping)).toMatchObject({ data: { name: 'B', probability: 45 }, warnings: ['Unknown stage “zombie”; using the default'] });
  });

  it('keeps references by name for tasks and strips the formula-escape apostrophe', () => {
    const r = buildRow('tasks', ['Title', 'Project', 'Status'], ["'=1+1 budget check", 'Greenleaf', 'In progress'], { title: 'Title', project: 'Project', status: 'Status' });
    expect(r.data).toEqual({ title: '=1+1 budget check', status: 'in_progress' });
    expect(r.refs).toEqual({ project: 'Greenleaf' });
    expect(unescapeCell("'hello")).toBe("'hello");
  });
});

describe('units in number cells (Round 13)', () => {
  it('reads durations as minutes', () => {
    expect(parseMinutes('45')).toBe(45);
    expect(parseMinutes('2h')).toBe(120);
    expect(parseMinutes('1h 30m')).toBe(90);
    expect(parseMinutes('1h30')).toBe(90);
    expect(parseMinutes('1:30')).toBe(90);
    expect(parseMinutes('1.5 hours')).toBe(90);
    expect(parseMinutes('1,5 h')).toBe(90);
    expect(parseMinutes('90 min')).toBe(90);
    expect(parseMinutes('2 hrs and 15 mins')).toBe(135);
    expect(parseMinutes('soon')).toBe(null);
    expect(parseMinutes('3 days')).toBe(null);
  });

  it('reads k and M suffixes on money', () => {
    expect(parseMoney('5k')).toBe(5000);
    expect(parseMoney('$1.2M')).toBe(1_200_000);
    expect(parseMoney('€ 2,5K')).toBe(2500);
    expect(parseMoney('12 kg')).toBe(12);
  });
});

describe('export round trip (Round 14)', () => {
  it('reads back every repeat rule the export writes', () => {
    const rules: RecurrenceInput[] = [
      { freq: 'daily', interval: 1 },
      { freq: 'daily', interval: 3, until: '2027-01-31' },
      { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] },
      { freq: 'weekly', interval: 2, weekdays: [4], until: '2027-06-30' },
      { freq: 'weekly', interval: 1 },
      { freq: 'monthly', interval: 1, monthDay: 31 },
      { freq: 'monthly', interval: 6, monthDay: 1 },
    ];
    for (const input of rules) {
      const rule = normalizeRecurrence(input, '2026-12-21');
      const parsed = parseRecurrence(describeRecurrence(rule));
      expect(parsed).not.toBeNull();
      expect(normalizeRecurrence(parsed!, '2026-12-21')).toEqual(rule);
    }
    expect(parseRecurrence('Every week on Tues and Thursday')).toEqual({ freq: 'weekly', interval: 1, weekdays: [2, 4] });
    expect(parseRecurrence('every 2 months on day 15')).toEqual({ freq: 'monthly', interval: 2, monthDay: 15 });
    for (const bad of ['', 'Biweekly', 'Weekly on day 3', 'Daily on Mon', 'Monthly on day 32', 'Every 0 days', 'Weekly on Funday', 'Daily until soon'])
      expect(parseRecurrence(bad)).toBeNull();
  });

  it('maps the export’s Repeats and Completed at columns and keeps the completion day only for done tasks', () => {
    const headers = ['Title', 'Status', 'Priority', 'Due date', 'Estimate (min)', 'Project', 'Prospect', 'Tags', 'Repeats', 'Tracked (min)', 'Completed at', 'Created', 'Description'];
    const mapping = suggestMapping('tasks', headers);
    expect(mapping).toMatchObject({ recurrence: 'Repeats', completedAt: 'Completed at' });
    expect(Object.values(mapping)).not.toContain('Created');
    const done = buildRow('tasks', headers, ['T', 'done', 'medium', '2026-12-01', '', '', '', '', 'Weekly on Mon', '0', '2026-12-02', '2026-11-01', ''], mapping);
    expect(done.data).toMatchObject({ status: 'done', completedAt: '2026-12-02', recurrence: { freq: 'weekly', interval: 1, weekdays: [1] } });
    const open = buildRow('tasks', headers, ['T', 'todo', 'medium', '2026-12-01', '', '', '', '', '', '0', '2026-12-02', '2026-11-01', ''], mapping);
    expect(open.data.completedAt).toBeUndefined();
  });
});
