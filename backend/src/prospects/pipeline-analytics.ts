import { ACTIVE_STAGES, PROSPECT_SOURCES, PROSPECT_STAGES, type ProspectSource, type ProspectStage } from '../common/enums';
import { round2 } from '../common/utils/text';
import { addMonths, localDate, startOfLocalDay } from '../common/utils/time';
import { dateDiff, detectStale, type StaleInfo } from './stale';

/**
 * Pipeline analytics (pure): conversion funnel, stage velocity, win rate by source, revenue
 * forecast from the weighted pipeline by expected close date, lost reasons and stale deals.
 *
 * Inputs are plain rows so the maths is unit-testable without a database. Stage history comes
 * from `stage_change` activities (see `parseStageChange`).
 */

export const FUNNEL_STAGES = PROSPECT_STAGES.filter((s) => s !== 'lost');
const STAGE_INDEX = new Map<ProspectStage, number>(FUNNEL_STAGES.map((s, i) => [s, i]));
const DAY = 86_400_000;

export interface AnalyticsProspect {
  id: string;
  name: string;
  company: string | null;
  stage: ProspectStage;
  source: ProspectSource;
  value: number;
  probability: number;
  createdAt: string;
  updatedAt: string;
  wonAt: string | null;
  stageChangedAt: string | null;
  expectedCloseDate: string | null;
  lastContactedAt: string | null;
  lostReason: string | null;
  hasUpcomingFollowUp: boolean;
}

export interface StageChange {
  prospectId: string;
  from: ProspectStage;
  to: ProspectStage;
  at: string;
}

const LABEL_TO_STAGE = new Map<string, ProspectStage>(PROSPECT_STAGES.map((s) => [s, s]));

/** Parses the backend's own stage-change activity text: "Stage changed from Lead to Proposal[ — reason: …]". */
export function parseStageChange(content: string): { from: ProspectStage; to: ProspectStage } | null {
  const m = /^Stage changed from (\w+) to (\w+)/i.exec(content.trim());
  if (!m) return null;
  const from = LABEL_TO_STAGE.get(m[1].toLowerCase());
  const to = LABEL_TO_STAGE.get(m[2].toLowerCase());
  return from && to ? { from, to } : null;
}

export interface FunnelStep {
  stage: ProspectStage;
  reached: number;
  value: number;
  current: number;
  /** % of the previous step that reached this one (null for the first). */
  conversion: number | null;
}

export interface StageVelocity {
  stage: ProspectStage;
  /** Average / median days deals spent in the stage before moving on (completed stays only). */
  avgDays: number | null;
  medianDays: number | null;
  samples: number;
  /** Open deals in the stage now and their average age in it. */
  openDeals: number;
  openAvgDays: number | null;
}

export interface SourceStats {
  source: ProspectSource;
  deals: number;
  open: number;
  won: number;
  lost: number;
  winRate: number | null;
  wonValue: number;
  pipelineValue: number;
  avgDealSize: number | null;
}

export interface ForecastMonth {
  month: string;
  /** Revenue already won this month (current month only). */
  won: number;
  weighted: number;
  bestCase: number;
  deals: number;
  /** Deals whose close date already passed, rolled into the current month. */
  overdueDeals: number;
}

export interface StaleDeal extends StaleInfo {
  id: string;
  name: string;
  company: string | null;
  stage: ProspectStage;
  value: number;
  probability: number;
}

export interface PipelineAnalytics {
  generatedAt: string;
  months: number;
  from: string;
  today: string;
  summary: {
    openDeals: number;
    pipelineValue: number;
    weightedValue: number;
    won: number;
    lost: number;
    winRate: number | null;
    wonValue: number;
    avgDealSize: number | null;
    avgCycleDays: number | null;
    staleCount: number;
    staleValue: number;
    weightedNext90Days: number;
  };
  funnel: FunnelStep[];
  velocity: StageVelocity[];
  bySource: SourceStats[];
  forecast: { months: ForecastMonth[]; unscheduled: { deals: number; value: number; weighted: number } };
  lostReasons: { reason: string; count: number; value: number }[];
  staleDeals: StaleDeal[];
}

export interface AnalyticsInput {
  prospects: AnalyticsProspect[];
  changes: StageChange[];
  now: Date;
  tz: string;
  /** Look-back window in months (cohort and closed deals). */
  months: number;
  forecastMonths?: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const med = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const weighted = (p: AnalyticsProspect) => (p.value * p.probability) / 100;

function normalizeReason(r: string): string {
  return r.trim().toLowerCase().replace(/[.!\s]+$/, '').replace(/\s+/g, ' ');
}

export function computePipelineAnalytics(input: AnalyticsInput): PipelineAnalytics {
  const { prospects, now, tz } = input;
  const months = Math.max(1, Math.min(36, Math.round(input.months)));
  const today = localDate(now, tz);
  const thisMonth = today.slice(0, 7);
  const fromMonth = addMonths(thisMonth, -(months - 1));
  // The window starts at local midnight on the 1st (not UTC midnight), like every other month bucket.
  const fromIso = startOfLocalDay(`${fromMonth}-01`, tz).toISOString();
  const nowIso = now.toISOString();

  const changesBy = new Map<string, StageChange[]>();
  for (const c of [...input.changes].sort((a, b) => a.at.localeCompare(b.at))) {
    const list = changesBy.get(c.prospectId) ?? [];
    list.push(c);
    changesBy.set(c.prospectId, list);
  }
  const lostAt = (p: AnalyticsProspect) => {
    const toLost = (changesBy.get(p.id) ?? []).filter((c) => c.to === 'lost').pop();
    return toLost?.at ?? p.stageChangedAt ?? p.updatedAt;
  };
  const inWindow = (iso: string | null) => !!iso && iso >= fromIso;

  // ---------------------------------------------------------------- funnel (cohort: created in window)
  const cohort = prospects.filter((p) => inWindow(p.createdAt));
  const reachedIdx = (p: AnalyticsProspect) => {
    let max = p.stage === 'lost' ? 0 : (STAGE_INDEX.get(p.stage) ?? 0);
    for (const c of changesBy.get(p.id) ?? []) {
      for (const s of [c.from, c.to]) if (s !== 'lost') max = Math.max(max, STAGE_INDEX.get(s) ?? 0);
    }
    return max;
  };
  const reach = new Map(cohort.map((p) => [p.id, reachedIdx(p)]));
  const funnel: FunnelStep[] = FUNNEL_STAGES.map((stage, i) => {
    const hit = cohort.filter((p) => (reach.get(p.id) ?? 0) >= i);
    return { stage, reached: hit.length, value: round2(hit.reduce((s, p) => s + p.value, 0)), current: cohort.filter((p) => p.stage === stage).length, conversion: null };
  });
  for (let i = 1; i < funnel.length; i++) funnel[i].conversion = pct(funnel[i].reached, funnel[i - 1].reached);

  // ---------------------------------------------------------------- velocity
  const stays = new Map<ProspectStage, number[]>();
  for (const p of prospects) {
    const list = changesBy.get(p.id) ?? [];
    let stage: ProspectStage = list.length ? list[0].from : p.stage;
    let since = p.createdAt;
    for (const c of list) {
      if (c.at >= fromIso && c.at > since) {
        const arr = stays.get(stage) ?? [];
        arr.push((Date.parse(c.at) - Date.parse(since)) / DAY);
        stays.set(stage, arr);
      }
      stage = c.to;
      since = c.at;
    }
  }
  const open = prospects.filter((p) => ACTIVE_STAGES.includes(p.stage));
  const enteredAt = (p: AnalyticsProspect) => p.stageChangedAt ?? (changesBy.get(p.id) ?? []).slice(-1)[0]?.at ?? p.createdAt;
  const velocity: StageVelocity[] = ACTIVE_STAGES.map((stage) => {
    const xs = stays.get(stage) ?? [];
    const here = open.filter((p) => p.stage === stage);
    return {
      stage,
      avgDays: r1(avg(xs)),
      medianDays: r1(med(xs)),
      samples: xs.length,
      openDeals: here.length,
      openAvgDays: r1(avg(here.map((p) => Math.max(0, (now.getTime() - Date.parse(enteredAt(p))) / DAY)))),
    };
  });

  // ---------------------------------------------------------------- closed deals in window
  const wonIn = prospects.filter((p) => p.stage === 'won' && inWindow(p.wonAt));
  const lostIn = prospects.filter((p) => p.stage === 'lost' && inWindow(lostAt(p)));
  const wonValue = round2(wonIn.reduce((s, p) => s + p.value, 0));

  // ---------------------------------------------------------------- by source (cohort + closed in window)
  const sourcePool = new Map<string, AnalyticsProspect>();
  for (const p of [...cohort, ...wonIn, ...lostIn, ...open]) sourcePool.set(p.id, p);
  const bySource: SourceStats[] = PROSPECT_SOURCES.map((source) => {
    const rows = [...sourcePool.values()].filter((p) => p.source === source);
    const won = rows.filter((p) => p.stage === 'won');
    const lost = rows.filter((p) => p.stage === 'lost');
    const openRows = rows.filter((p) => ACTIVE_STAGES.includes(p.stage));
    const wv = won.reduce((s, p) => s + p.value, 0);
    return {
      source,
      deals: rows.length,
      open: openRows.length,
      won: won.length,
      lost: lost.length,
      winRate: pct(won.length, won.length + lost.length),
      wonValue: round2(wv),
      pipelineValue: round2(openRows.reduce((s, p) => s + p.value, 0)),
      avgDealSize: won.length ? round2(wv / won.length) : null,
    };
  })
    .filter((s) => s.deals > 0)
    .sort((a, b) => b.wonValue - a.wonValue || b.deals - a.deals);

  // ---------------------------------------------------------------- forecast
  const horizon = Math.max(1, Math.min(12, input.forecastMonths ?? 6));
  const forecastMonths: ForecastMonth[] = Array.from({ length: horizon }, (_, i) => ({ month: addMonths(thisMonth, i), won: 0, weighted: 0, bestCase: 0, deals: 0, overdueDeals: 0 }));
  const byMonth = new Map(forecastMonths.map((m) => [m.month, m]));
  const unscheduled = { deals: 0, value: 0, weighted: 0 };
  let weightedNext90Days = 0;
  for (const p of open) {
    if (!p.expectedCloseDate) {
      unscheduled.deals++;
      unscheduled.value += p.value;
      unscheduled.weighted += weighted(p);
      continue;
    }
    const overdue = p.expectedCloseDate < today;
    const bucket = byMonth.get(overdue ? thisMonth : p.expectedCloseDate.slice(0, 7));
    if (dateDiff(today, p.expectedCloseDate) <= 90) weightedNext90Days += weighted(p);
    if (!bucket) continue; // beyond the horizon
    bucket.deals++;
    bucket.weighted += weighted(p);
    bucket.bestCase += p.value;
    if (overdue) bucket.overdueDeals++;
  }
  for (const p of prospects) if (p.stage === 'won' && p.wonAt && localDate(p.wonAt, tz).slice(0, 7) === thisMonth) forecastMonths[0].won += p.value;
  for (const m of forecastMonths) {
    m.won = round2(m.won);
    m.weighted = round2(m.weighted);
    m.bestCase = round2(m.bestCase);
  }

  // ---------------------------------------------------------------- lost reasons
  const reasons = new Map<string, { reason: string; count: number; value: number }>();
  for (const p of lostIn) {
    const raw = p.lostReason?.trim() || 'No reason given';
    const key = normalizeReason(raw);
    const r = reasons.get(key) ?? { reason: raw.replace(/[.!\s]+$/, ''), count: 0, value: 0 };
    r.count++;
    r.value = round2(r.value + p.value);
    reasons.set(key, r);
  }

  // ---------------------------------------------------------------- stale deals
  const severity = { close_date_passed: 3, no_contact: 2, stuck_in_stage: 1 } as const;
  const staleDeals: StaleDeal[] = open
    .map((p) => ({ p, s: detectStale(p, now, today) }))
    .filter((x): x is { p: AnalyticsProspect; s: StaleInfo } => x.s !== null)
    .sort((a, b) => severity[b.s.reason] - severity[a.s.reason] || b.p.value - a.p.value || b.s.days - a.s.days)
    .map(({ p, s }) => ({ id: p.id, name: p.name, company: p.company, stage: p.stage, value: p.value, probability: p.probability, ...s }));

  const cycle = wonIn.map((p) => Math.max(0, (Date.parse(p.wonAt!) - Date.parse(p.createdAt)) / DAY));
  return {
    generatedAt: nowIso,
    months,
    from: `${fromMonth}-01`,
    today,
    summary: {
      openDeals: open.length,
      pipelineValue: round2(open.reduce((s, p) => s + p.value, 0)),
      weightedValue: round2(open.reduce((s, p) => s + weighted(p), 0)),
      won: wonIn.length,
      lost: lostIn.length,
      winRate: pct(wonIn.length, wonIn.length + lostIn.length),
      wonValue,
      avgDealSize: wonIn.length ? round2(wonValue / wonIn.length) : null,
      avgCycleDays: r1(avg(cycle)),
      staleCount: staleDeals.length,
      staleValue: round2(staleDeals.reduce((s, d) => s + d.value, 0)),
      weightedNext90Days: round2(weightedNext90Days),
    },
    funnel,
    velocity,
    bySource,
    forecast: { months: forecastMonths, unscheduled: { deals: unscheduled.deals, value: round2(unscheduled.value), weighted: round2(unscheduled.weighted) } },
    lostReasons: [...reasons.values()].sort((a, b) => b.count - a.count || b.value - a.value).slice(0, 8),
    staleDeals: staleDeals.slice(0, 25),
  };
}
