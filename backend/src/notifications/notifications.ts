/**
 * The in-app notification feed, computed from live data by pure rules (unit tested). The service
 * gathers the rows; read state is merged in afterwards.
 */
import { addDays } from '../common/utils/time';

export const NOTIFICATION_KINDS = [
  'task_overdue',
  'task_due',
  'follow_up_overdue',
  'follow_up_due',
  'invoice_overdue',
  'timer_running',
  'project_due',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export type NotificationSeverity = 'danger' | 'warning' | 'info';

export interface NotificationItem {
  /** Stable key, e.g. `task_overdue:<taskId>:<dueDate>`. */
  id: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  body: string;
  /** When it became relevant (ISO). */
  at: string;
  href: string;
  entity: { type: 'task' | 'follow_up' | 'invoice' | 'time_entry' | 'project'; id: string };
  read: boolean;
}

export interface NotificationInput {
  today: string;
  nowIso: string;
  /** Local midnight (ISO) of a date: used for `at` of date-based items. */
  startOf: (date: string) => string;
  currency: string;
  tasks: { id: string; title: string; dueDate: string | null; projectName: string | null }[];
  followUps: { id: string; title: string; dueAt: string; prospectId: string; prospectName: string }[];
  invoices: { id: string; number: string; dueDate: string; clientName: string; amountDue: number; daysOverdue: number; /** Defaults to the user's currency. */ currency?: string }[];
  runningTimer: { id: string; label: string; startedAt: string; minutes: number } | null;
  projects: { id: string; name: string; dueDate: string | null }[];
}

/** A running timer is worth flagging after this long. */
export const LONG_TIMER_MINUTES = 240;
/** Project deadlines are announced this many days ahead. */
export const PROJECT_DUE_DAYS = 3;
export const MAX_NOTIFICATIONS = 60;

const SEVERITY_RANK: Record<NotificationSeverity, number> = { danger: 0, warning: 1, info: 2 };

/** "$2,400", "$0.40": cents only when the amount has some (a small balance must not read "$0"). */
const money = (value: number, currency: string) => {
  const rounded = Math.round(value * 100) / 100;
  const digits = Number.isInteger(rounded) ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(rounded);
  } catch {
    return `${rounded.toFixed(digits)} ${currency}`;
  }
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function buildNotifications(input: NotificationInput): Omit<NotificationItem, 'read'>[] {
  const out: Omit<NotificationItem, 'read'>[] = [];
  const tomorrow = addDays(input.today, 1);

  for (const t of input.tasks) {
    if (!t.dueDate || t.dueDate > input.today) continue;
    const where = t.projectName ? ` · ${t.projectName}` : '';
    if (t.dueDate < input.today) {
      out.push({
        id: `task_overdue:${t.id}:${t.dueDate}`,
        kind: 'task_overdue',
        severity: 'danger',
        title: `Overdue: ${t.title}`,
        body: `Was due ${t.dueDate}${where}`,
        at: input.startOf(addDays(t.dueDate, 1)),
        href: `/tasks?task=${t.id}`,
        entity: { type: 'task', id: t.id },
      });
    } else {
      out.push({
        id: `task_due:${t.id}:${t.dueDate}`,
        kind: 'task_due',
        severity: 'warning',
        title: `Due today: ${t.title}`,
        body: `Task${where}`,
        at: input.startOf(input.today),
        href: `/tasks?task=${t.id}`,
        entity: { type: 'task', id: t.id },
      });
    }
  }

  const endOfToday = input.startOf(tomorrow);
  for (const f of input.followUps) {
    if (f.dueAt >= endOfToday) continue;
    const overdue = f.dueAt < input.nowIso;
    out.push({
      id: `${overdue ? 'follow_up_overdue' : 'follow_up_due'}:${f.id}:${f.dueAt.slice(0, 16)}`,
      kind: overdue ? 'follow_up_overdue' : 'follow_up_due',
      severity: overdue ? 'danger' : 'info',
      title: `${overdue ? 'Follow-up overdue' : 'Follow up today'}: ${f.prospectName}`,
      body: f.title,
      at: overdue ? f.dueAt : input.startOf(input.today),
      href: `/prospects/${f.prospectId}`,
      entity: { type: 'follow_up', id: f.id },
    });
  }

  for (const inv of input.invoices) {
    if (inv.daysOverdue <= 0) continue;
    out.push({
      id: `invoice_overdue:${inv.id}:${inv.dueDate}`,
      kind: 'invoice_overdue',
      severity: 'danger',
      title: `${inv.number} is overdue`,
      body: `${money(inv.amountDue, inv.currency ?? input.currency)} from ${inv.clientName}, ${plural(inv.daysOverdue, 'day')} late`,
      at: input.startOf(addDays(inv.dueDate, 1)),
      href: `/invoices/${inv.id}`,
      entity: { type: 'invoice', id: inv.id },
    });
  }

  const timer = input.runningTimer;
  if (timer && timer.minutes >= LONG_TIMER_MINUTES) {
    out.push({
      id: `timer_running:${timer.id}`,
      kind: 'timer_running',
      severity: 'warning',
      title: `Timer running for ${hours(timer.minutes)}`,
      body: `${timer.label}. Still working, or did you forget to stop it?`,
      at: new Date(new Date(timer.startedAt).getTime() + LONG_TIMER_MINUTES * 60_000).toISOString(),
      href: '/time',
      entity: { type: 'time_entry', id: timer.id },
    });
  }

  const horizon = addDays(input.today, PROJECT_DUE_DAYS);
  for (const p of input.projects) {
    if (!p.dueDate || p.dueDate < input.today || p.dueDate > horizon) continue;
    const when = p.dueDate === input.today ? 'today' : p.dueDate === tomorrow ? 'tomorrow' : `on ${p.dueDate}`;
    out.push({
      id: `project_due:${p.id}:${p.dueDate}`,
      kind: 'project_due',
      severity: p.dueDate === input.today ? 'warning' : 'info',
      title: `${p.name} is due ${when}`,
      body: 'Project deadline',
      at: input.startOf(addDays(p.dueDate, -PROJECT_DUE_DAYS) < input.today ? input.today : addDays(p.dueDate, -PROJECT_DUE_DAYS)),
      href: `/projects/${p.id}`,
      entity: { type: 'project', id: p.id },
    });
  }

  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return out.slice(0, MAX_NOTIFICATIONS);
}
