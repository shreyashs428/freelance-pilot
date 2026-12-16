/**
 * "Next best actions": a deterministic rules engine that turns the user's live data into a short,
 * ranked list of things worth doing now (chase money, follow up, unblock deals, ship work).
 * Pure functions only: the service gathers the rows, this module scores them. Works without AI;
 * each action carries a ready-made copilot prompt for when AI is enabled.
 */

export const NEXT_ACTION_KINDS = [
  'stop_long_timer',
  'chase_invoice',
  'overdue_follow_up',
  'overdue_task',
  'send_draft_invoice',
  'bill_unbilled_time',
  'revive_cold_deal',
  'update_close_date',
  'project_deadline',
] as const;
export type NextActionKind = (typeof NEXT_ACTION_KINDS)[number];

export type NextActionPriority = 'high' | 'medium' | 'low';

export interface NextAction {
  /** Stable id (`kind:entityId`), so the UI can animate and dismiss items across refreshes. */
  id: string;
  kind: NextActionKind;
  priority: NextActionPriority;
  /** 0-100, higher first. */
  score: number;
  title: string;
  reason: string;
  entity: { type: 'invoice' | 'prospect' | 'task' | 'project' | 'time_entry'; id: string; name: string } | null;
  /** In-app route that opens the thing to act on. */
  href: string;
  /** A ready-to-send copilot message for this action. */
  prompt: string;
}

export interface NextActionsView {
  generatedAt: string;
  items: NextAction[];
}

export interface NextActionInput {
  today: string; // YYYY-MM-DD in the user's timezone
  nowIso: string;
  currency: string;
  invoices: { id: string; number: string; status: string; clientName: string; amountDue: number; total: number; daysOverdue: number; createdAt: string; /** Defaults to the user's currency. */ currency?: string }[];
  followUps: { id: string; prospectId: string; prospectName: string; title: string; dueAt: string }[];
  tasks: { id: string; title: string; status: string; priority: string; dueDate: string | null; projectName: string | null }[];
  prospects: { id: string; name: string; company: string | null; stage: string; value: number; lastContactedAt: string | null; createdAt: string; updatedAt: string; hasPendingFollowUp: boolean; expectedCloseDate?: string | null }[];
  unbilled: { projectId: string | null; projectName: string | null; prospectName: string | null; minutes: number; amount: number; oldestStartedAt: string }[];
  runningTimer: { id: string; description: string | null; startedAt: string; taskTitle: string | null; projectName: string | null } | null;
  projects: { id: string; name: string; status: string; dueDate: string | null; openTaskCount: number }[];
}

const DAY_MS = 86_400_000;
const COLD_STAGES = new Set(['qualified', 'proposal', 'negotiation']);
const PRIORITY_BONUS: Record<string, number> = { urgent: 25, high: 15, medium: 5, low: 0 };
/** Thresholds (tuned for a solo freelancer). */
export const RULES = {
  coldAfterDays: 14,
  draftStaleAfterDays: 2,
  unbilledMinAmount: 200,
  unbilledMinAgeDays: 14,
  longTimerHours: 4,
  projectHorizonDays: 7,
  maxTasks: 3,
} as const;

function daysBetween(fromIso: string, toIso: string): number {
  return Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / DAY_MS);
}

function dateDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** "2,400 USD", "1,234.50 USD": whole amounts without decimals, otherwise always two. */
function money(n: number, currency: string): string {
  const rounded = Math.round(n * 100) / 100;
  const digits = Number.isInteger(rounded) ? 0 : 2;
  return `${rounded.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`;
}

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function priorityOf(score: number): NextActionPriority {
  return score >= 70 ? 'high' : score >= 50 ? 'medium' : 'low';
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Ranks every candidate action; returns at most `limit`, one per entity, highest score first. */
export function computeNextActions(input: NextActionInput, limit = 8): NextAction[] {
  const out: Omit<NextAction, 'priority'>[] = [];
  const { currency } = input;

  if (input.runningTimer) {
    const t = input.runningTimer;
    const runningHours = (Date.parse(input.nowIso) - Date.parse(t.startedAt)) / 3_600_000;
    if (runningHours >= RULES.longTimerHours) {
      const label = t.taskTitle ?? t.description ?? t.projectName ?? 'your timer';
      out.push({
        id: `stop_long_timer:${t.id}`,
        kind: 'stop_long_timer',
        score: 90,
        title: `Check the timer on ${label}`,
        reason: `It has been running for ${hours(Math.round(runningHours * 60))}; forgotten timers inflate invoices.`,
        entity: { type: 'time_entry', id: t.id, name: label },
        href: '/time',
        prompt: `My timer on "${label}" has been running for ${Math.round(runningHours)} hours. Should I stop it?`,
      });
    }
  }

  for (const inv of input.invoices) {
    if (inv.status === 'overdue' && inv.amountDue > 0) {
      const score = clamp(60 + Math.min(25, inv.daysOverdue) + Math.min(10, Math.log10(Math.max(1, inv.amountDue)) * 2.5), 0, 99);
      out.push({
        id: `chase_invoice:${inv.id}`,
        kind: 'chase_invoice',
        score,
        title: `Chase ${inv.number} from ${inv.clientName}`,
        reason: `${money(inv.amountDue, inv.currency ?? currency)} is ${plural(inv.daysOverdue, 'day')} overdue.`,
        entity: { type: 'invoice', id: inv.id, name: inv.number },
        href: `/invoices/${inv.id}`,
        prompt: `Draft a friendly payment reminder for invoice ${inv.number} (${inv.clientName}), which is ${plural(inv.daysOverdue, 'day')} overdue.`,
      });
    } else if (inv.status === 'draft' && inv.total > 0) {
      const age = daysBetween(inv.createdAt, input.nowIso);
      if (age >= RULES.draftStaleAfterDays) {
        out.push({
          id: `send_draft_invoice:${inv.id}`,
          kind: 'send_draft_invoice',
          score: clamp(48 + Math.min(15, age), 0, 75),
          title: `Send draft ${inv.number} to ${inv.clientName}`,
          reason: `${money(inv.total, inv.currency ?? currency)} has been sitting in drafts for ${plural(age, 'day')}.`,
          entity: { type: 'invoice', id: inv.id, name: inv.number },
          href: `/invoices/${inv.id}`,
          prompt: `Review draft invoice ${inv.number} for ${inv.clientName} and tell me if it's ready to send.`,
        });
      }
    }
  }

  for (const f of input.followUps) {
    if (f.dueAt >= input.nowIso) continue;
    const late = Math.max(0, daysBetween(f.dueAt, input.nowIso));
    out.push({
      id: `overdue_follow_up:${f.id}`,
      kind: 'overdue_follow_up',
      score: clamp(68 + Math.min(20, late * 2), 0, 95),
      title: `Follow up with ${f.prospectName}`,
      reason: late ? `“${f.title}” was due ${plural(late, 'day')} ago.` : `“${f.title}” is due now.`,
      entity: { type: 'prospect', id: f.prospectId, name: f.prospectName },
      href: `/prospects/${f.prospectId}`,
      prompt: `Help me with my overdue follow-up with ${f.prospectName}: "${f.title}". Draft the message.`,
    });
  }

  const overdueTasks = input.tasks
    .filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < input.today)
    .map((t) => ({ t, late: dateDiff(t.dueDate!, input.today) }))
    .sort((a, b) => (PRIORITY_BONUS[b.t.priority] ?? 0) - (PRIORITY_BONUS[a.t.priority] ?? 0) || b.late - a.late)
    .slice(0, RULES.maxTasks);
  for (const { t, late } of overdueTasks) {
    out.push({
      id: `overdue_task:${t.id}`,
      kind: 'overdue_task',
      score: clamp(50 + (PRIORITY_BONUS[t.priority] ?? 0) + Math.min(10, late), 0, 92),
      title: `Finish or reschedule “${t.title}”`,
      reason: `${t.priority[0].toUpperCase()}${t.priority.slice(1)} priority, ${plural(late, 'day')} overdue${t.projectName ? ` on ${t.projectName}` : ''}.`,
      entity: { type: 'task', id: t.id, name: t.title },
      // `?task=<id>` opens that task's drawer, as notifications and calendar items do.
      href: `/tasks?task=${t.id}`,
      prompt: `My task "${t.title}" is ${plural(late, 'day')} overdue. Help me finish it or pick a realistic new due date.`,
    });
  }

  for (const g of input.unbilled) {
    const age = Math.max(0, daysBetween(g.oldestStartedAt, input.nowIso));
    if (g.amount < RULES.unbilledMinAmount && age < RULES.unbilledMinAgeDays) continue;
    if (g.minutes <= 0) continue;
    const name = g.projectName ?? g.prospectName ?? 'time without a project';
    out.push({
      id: `bill_unbilled_time:${g.projectId ?? 'none'}`,
      kind: 'bill_unbilled_time',
      score: clamp(42 + Math.min(25, g.amount / 150) + Math.min(10, age / 3), 0, 80),
      title: `Invoice ${hours(g.minutes)} on ${name}`,
      reason: `${money(g.amount, currency)} of billable time is not invoiced yet (oldest from ${plural(age, 'day')} ago).`,
      entity: g.projectId ? { type: 'project', id: g.projectId, name } : null,
      href: g.projectId ? `/projects/${g.projectId}` : '/invoices',
      prompt: `Draft an invoice for the unbilled time on ${name}.`,
    });
  }

  for (const p of input.prospects) {
    if (!COLD_STAGES.has(p.stage) || p.hasPendingFollowUp) continue;
    const last = p.lastContactedAt ?? p.createdAt;
    const silent = daysBetween(last, input.nowIso);
    if (silent < RULES.coldAfterDays) continue;
    const label = p.company ? `${p.name} (${p.company})` : p.name;
    out.push({
      id: `revive_cold_deal:${p.id}`,
      kind: 'revive_cold_deal',
      score: clamp(40 + Math.min(25, p.value / 600) + Math.min(15, (silent - RULES.coldAfterDays) / 2) + (p.stage === 'negotiation' ? 8 : p.stage === 'proposal' ? 5 : 0), 0, 85),
      title: `Re-engage ${label}`,
      reason: `${money(p.value, currency)} deal in ${p.stage}, no contact for ${plural(silent, 'day')} and nothing scheduled.`,
      entity: { type: 'prospect', id: p.id, name: p.name },
      href: `/prospects/${p.id}`,
      prompt: `Draft a short follow-up email to re-engage ${p.name} — we haven't talked in ${silent} days.`,
    });
  }

  // Round 4: open deals whose expected close date has passed (the forecast is wrong until it's fixed).
  for (const p of input.prospects) {
    if (!p.expectedCloseDate || p.stage === 'won' || p.stage === 'lost') continue;
    const late = dateDiff(p.expectedCloseDate, input.today);
    if (late <= 0) continue;
    const label = p.company ? `${p.name} (${p.company})` : p.name;
    out.push({
      id: `update_close_date:${p.id}`,
      kind: 'update_close_date',
      score: clamp(45 + Math.min(20, p.value / 800) + Math.min(15, late) + (p.stage === 'negotiation' ? 5 : 0), 0, 82),
      title: `Update the close date for ${label}`,
      reason: `Expected to close ${plural(late, 'day')} ago and still in ${p.stage}; your forecast counts it this month.`,
      entity: { type: 'prospect', id: p.id, name: p.name },
      href: `/prospects/${p.id}`,
      prompt: `${p.name}'s deal was expected to close ${late} days ago and is still in ${p.stage}. Help me decide whether to follow up, move the close date or mark it lost.`,
    });
  }

  for (const pr of input.projects) {
    if (pr.status !== 'active' || !pr.dueDate || pr.openTaskCount <= 0) continue;
    const left = dateDiff(input.today, pr.dueDate);
    if (left < 0 || left > RULES.projectHorizonDays) continue;
    out.push({
      id: `project_deadline:${pr.id}`,
      kind: 'project_deadline',
      score: clamp(50 + (RULES.projectHorizonDays - left) * 3, 0, 80),
      title: `Plan the finish of ${pr.name}`,
      reason: `Due ${left === 0 ? 'today' : `in ${plural(left, 'day')}`} with ${plural(pr.openTaskCount, 'open task')}.`,
      entity: { type: 'project', id: pr.id, name: pr.name },
      href: `/projects/${pr.id}`,
      prompt: `${pr.name} is due ${left === 0 ? 'today' : `in ${left} days`} with ${pr.openTaskCount} open tasks. Plan what I should do to deliver on time.`,
    });
  }

  const seen = new Set<string>();
  return out
    .map((a) => ({ ...a, score: Math.round(a.score) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .filter((a) => {
      const key = a.entity ? `${a.entity.type}:${a.entity.id}` : a.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map((a) => ({ ...a, priority: priorityOf(a.score) }));
}
