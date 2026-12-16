import { findDuplicateGroups, mergeRecords, normalizeName, type MergeRecord } from './merge';

describe('findDuplicateGroups', () => {
  const row = (id: string, name: string, company: string | null, email: string | null = null, phone: string | null = null) => ({ id, name, company, email, phone });

  it('groups by email, phone, name + company and bare names', () => {
    const groups = findDuplicateGroups([
      row('a', 'Sarah Chen', 'Acme Analytics', 'sarah@acme.io'),
      row('b', 'S. Chen', 'Acme', 'SARAH@acme.io '),
      row('c', 'Marcus Webb', 'Northwind Logistics Inc.', null, '+1 (312) 555-0178'),
      row('d', 'Marcus Webb', 'Northwind Logistics', null),
      row('e', 'Emma Larsen', null),
      row('f', 'Emma Larsen', 'Fjord Studio'),
      row('g', 'Tom Becker', 'Kite'),
      row('h', 'Tom Becker', 'Other Co'),
      row('i', 'Ann Lee', null, null, '312 555 0178'),
    ]);
    const byIds = Object.fromEntries(groups.map((g) => [g.ids.sort().join(','), g.reason]));
    expect(byIds).toEqual({ 'a,b': 'same_email', 'c,d,i': 'same_phone', 'e,f': 'same_name' });
  });

  it('normalises names (accents, punctuation, company suffixes)', () => {
    expect(normalizeName('  Café Müller GmbH. ')).toBe('cafe muller');
    expect(normalizeName(null)).toBe('');
  });
});

describe('mergeRecords', () => {
  const base: MergeRecord = {
    name: 'Sarah Chen',
    company: 'Acme',
    email: null,
    phone: '+1 415',
    website: null,
    source: 'other',
    stage: 'proposal',
    value: 18000,
    probability: 60,
    expectedCloseDate: null,
    lostReason: null,
    tags: ['saas'],
    notes: 'VP Product',
    lastContactedAt: '2026-12-10T00:00:00Z',
    createdAt: '2026-11-01T00:00:00Z',
  };
  const other: MergeRecord = { ...base, name: 'S. Chen', company: 'Acme Inc', email: 'sarah@acme.io', phone: null, source: 'website', stage: 'lead', value: 0, probability: 10, expectedCloseDate: '2027-01-12', tags: ['web-form', 'SaaS'], notes: 'Contact form', lastContactedAt: '2026-12-12T00:00:00Z', createdAt: '2026-10-01T00:00:00Z' };

  it('keeps the target, fills its gaps and combines tags, notes and dates', () => {
    const m = mergeRecords(base, other);
    expect(m).toMatchObject({ name: 'Sarah Chen', company: 'Acme', email: 'sarah@acme.io', phone: '+1 415', source: 'website', stage: 'proposal', value: 18000, probability: 60, expectedCloseDate: '2027-01-12', lastContactedAt: '2026-12-12T00:00:00Z', createdAt: '2026-10-01T00:00:00Z' });
    expect(m.tags).toEqual(['saas', 'web-form']);
    expect(m.notes).toBe('VP Product\n\n— Merged from S. Chen (Acme Inc) —\nContact form');
  });

  it('honours explicit choices; stage carries its probability', () => {
    const m = mergeRecords(base, other, { name: 'source', stage: 'source', phone: 'source' });
    expect(m).toMatchObject({ name: 'S. Chen', stage: 'lead', probability: 10, phone: null });
  });

  it('does not duplicate notes already contained in the target', () => {
    expect(mergeRecords({ ...base, notes: 'VP Product. Contact form' }, other).notes).toBe('VP Product. Contact form');
    expect(mergeRecords({ ...base, notes: null }, other).notes).toBe('Contact form');
  });
});
