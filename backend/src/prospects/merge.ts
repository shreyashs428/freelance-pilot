import type { ProspectSource, ProspectStage } from '../common/enums';
import { normalizeTags } from '../common/utils/text';

/**
 * Duplicate detection and field merging for prospects (pure).
 */

export interface DupCandidate {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
}

export type DuplicateReason = 'same_email' | 'same_phone' | 'same_name_company' | 'same_name';

export interface DuplicateGroup {
  ids: string[];
  reason: DuplicateReason;
  label: string;
}

/** Lowercase, accents stripped, punctuation and company suffixes removed, single spaces. */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(inc|llc|ltd|gmbh|corp|co|sa|sas|bv|ag|plc|limited|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Digits only, when there are at least 7 (short fragments are not identifying). */
export function normalizePhone(value: string | null | undefined): string {
  const d = (value ?? '').replace(/\D+/g, '');
  return d.length >= 7 ? d.slice(-10) : '';
}

const LABELS: Record<DuplicateReason, string> = {
  same_email: 'Same email address',
  same_phone: 'Same phone number',
  same_name_company: 'Same name and company',
  same_name: 'Same name, one has no company',
};

/**
 * Groups prospects that are probably the same person. Strong keys first (email, phone, name +
 * company); a bare name match only counts when one side has no company. Each prospect ends up in
 * at most one group (union–find over all matching pairs), labelled with its strongest reason.
 */
export function findDuplicateGroups(rows: DupCandidate[]): DuplicateGroup[] {
  const parent = new Map(rows.map((r) => [r.id, r.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const rank: DuplicateReason[] = ['same_email', 'same_phone', 'same_name_company', 'same_name'];
  const best = new Map<string, DuplicateReason>();
  const union = (a: string, b: string, reason: DuplicateReason) => {
    const ra = find(a);
    const rb = find(b);
    const reasons = [best.get(ra), best.get(rb), reason].filter((x): x is DuplicateReason => !!x);
    const top = reasons.sort((x, y) => rank.indexOf(x) - rank.indexOf(y))[0];
    if (ra !== rb) parent.set(rb, ra);
    best.set(ra, top);
  };
  const byKey = (key: (r: DupCandidate) => string, reason: DuplicateReason) => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      const k = key(r);
      if (!k) continue;
      const first = seen.get(k);
      if (first) union(first, r.id, reason);
      else seen.set(k, r.id);
    }
  };
  byKey((r) => normalizeEmail(r.email), 'same_email');
  byKey((r) => normalizePhone(r.phone), 'same_phone');
  byKey((r) => (normalizeName(r.name) && normalizeName(r.company) ? `${normalizeName(r.name)}|${normalizeName(r.company)}` : ''), 'same_name_company');
  // Bare name: only pair a prospect without a company with one that shares the name.
  const named = new Map<string, DupCandidate[]>();
  for (const r of rows) {
    const n = normalizeName(r.name);
    if (n.length < 3) continue;
    named.set(n, [...(named.get(n) ?? []), r]);
  }
  for (const list of named.values()) {
    const bare = list.filter((r) => !normalizeName(r.company));
    for (const b of bare) for (const o of list) if (o.id !== b.id) union(b.id, o.id, 'same_name');
  }

  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const root = find(r.id);
    groups.set(root, [...(groups.get(root) ?? []), r.id]);
  }
  return [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([root, ids]) => {
      const reason = best.get(root) ?? 'same_name';
      return { ids, reason, label: LABELS[reason] };
    });
}

// ------------------------------------------------------------------ field merge

export const MERGE_FIELDS = ['name', 'company', 'email', 'phone', 'website', 'source', 'stage', 'value', 'probability', 'expectedCloseDate', 'lostReason'] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeChoice = 'target' | 'source';

export interface MergeRecord {
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  source: ProspectSource;
  stage: ProspectStage;
  value: number;
  probability: number;
  expectedCloseDate: string | null;
  lostReason: string | null;
  tags: string[];
  notes: string | null;
  lastContactedAt: string | null;
  createdAt: string;
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'number' && v === 0);

/**
 * The merged record. Per field: an explicit choice wins; otherwise the target's value, unless it
 * is empty (null, '', 0 or the default 'other' source) and the source has one. Tags are unioned,
 * notes concatenated (once), lastContactedAt is the latest and createdAt the earliest.
 * `stage` and `probability` follow the same choice so they stay consistent.
 */
export function mergeRecords(target: MergeRecord, source: MergeRecord, choices: Partial<Record<MergeField, MergeChoice>> = {}): MergeRecord {
  const out: MergeRecord = { ...target };
  const o = out as unknown as Record<string, unknown>;
  const s = source as unknown as Record<string, unknown>;
  const t = target as unknown as Record<string, unknown>;
  for (const f of MERGE_FIELDS) {
    if (f === 'probability') continue;
    const choice = choices[f];
    if (choice === 'source') o[f] = s[f];
    else if (choice === 'target') o[f] = t[f];
    else if (f === 'source') o[f] = target.source === 'other' && source.source !== 'other' ? source.source : target.source;
    else if (f !== 'stage' && isEmpty(t[f]) && !isEmpty(s[f])) o[f] = s[f];
  }
  out.probability = (choices.probability ?? choices.stage) === 'source' ? source.probability : target.probability;
  if (out.stage !== 'lost') out.lostReason = null;
  out.tags = normalizeTags([...(target.tags ?? []), ...(source.tags ?? [])]);
  const tn = target.notes?.trim() ?? '';
  const sn = source.notes?.trim() ?? '';
  out.notes = !sn || tn.includes(sn) ? target.notes : !tn ? source.notes : `${tn}\n\n— Merged from ${source.name}${source.company ? ` (${source.company})` : ''} —\n${sn}`;
  out.lastContactedAt = [target.lastContactedAt, source.lastContactedAt].filter((x): x is string => !!x).sort().pop() ?? null;
  out.createdAt = [target.createdAt, source.createdAt].sort()[0];
  return out;
}
