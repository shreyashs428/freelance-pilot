import { Injectable } from '@nestjs/common';
import { In, IsNull } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { ACTIVE_STAGES, PROSPECT_STAGES, type ProspectStage } from '../common/enums';
import { round2 } from '../common/utils/text';
import { addDays, lastNDays, lastNMonths, localClock, localDate, startOfLocalDay } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { FollowUpsService, type FollowUpView } from '../follow-ups/follow-ups.service';
import { InvoicesService } from '../invoices/invoices.service';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { toActivityView, type ActivityView } from '../prospects/prospects.service';
import { Task } from '../tasks/task.entity';
import { TasksService, type TaskView } from '../tasks/tasks.service';
import { entryMinutes } from '../time-entries/time-math';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { Invoice } from '../invoices/invoice.entity';
import { incomeGoal, type IncomeGoalView } from './income-goal';

export interface DashboardView {
  tasks: { total: number; open: number; dueToday: number; overdue: number; completedThisWeek: number };
  prospects: {
    total: number;
    active: number;
    won: number;
    lost: number;
    pipelineValue: number;
    weightedValue: number;
    /** Percent of closed deals that were won; null until a deal has been won or lost. */
    winRate: number | null;
    byStage: { stage: ProspectStage; count: number; value: number }[];
  };
  followUps: { dueToday: number; overdue: number; upcoming: FollowUpView[] };
  time: { minutesThisWeek: number; billableMinutesThisWeek: number; earningsThisWeek: number; byDay: { date: string; minutes: number }[] };
  revenue: { wonThisMonth: number; wonByMonth: { month: string; value: number }[]; paidByMonth: { month: string; value: number }[] };
  invoices: {
    outstanding: number;
    outstandingCount: number;
    overdue: number;
    overdueCount: number;
    paidThisMonth: number;
    draftCount: number;
    unbilledAmount: number;
    unbilledMinutes: number;
  };
  /** Round 5: monthly income goal pacing (null when no goal is set). */
  goal: IncomeGoalView | null;
  todayTasks: TaskView[];
  recentActivity: (ActivityView & { prospectName: string })[];
}

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/**
 * Dashboard numbers. "Today", "this week" (Monday start) and months are evaluated in the user's
 * timezone. Task counts consider top-level tasks only (subtasks roll up into their parent).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DbService,
    private readonly tasksService: TasksService,
    private readonly followUpsService: FollowUpsService,
    private readonly invoicesService: InvoicesService,
  ) {}

  async get(user: User, now: Date = new Date()): Promise<DashboardView> {
    const m = this.db.manager;
    const userId = user.id;
    const clock = localClock(user.timezone, now);
    const days = lastNDays(clock.today, 7);
    const timeWindowStart = new Date(Math.min(startOfLocalDay(days[0], clock.tz).getTime(), clock.startOfWeek.getTime())).toISOString();

    const [tasks, prospects, pendingFollowUps, entries, projects, recent, sentInvoices] = await Promise.all([
      m.find(Task, { where: { userId, parentId: IsNull() } }),
      m.find(Prospect, { where: { userId } }),
      m.find(FollowUp, { where: { userId, done: false }, order: { dueAt: 'ASC', createdAt: 'ASC' } }),
      m
        .createQueryBuilder(TimeEntry, 'e')
        .where('e.userId = :userId AND (e.startedAt >= :start OR e.endedAt IS NULL)', { userId, start: timeWindowStart })
        .getMany(),
      m.find(Project, { select: { id: true, hourlyRate: true }, where: { userId } }),
      m.find(Activity, { where: { userId }, order: { occurredAt: 'DESC', createdAt: 'DESC' }, take: 8 }),
      user.monthlyIncomeGoal ? m.find(Invoice, { select: { id: true, total: true, dueDate: true }, where: { userId, status: 'sent', currency: user.currency || 'USD' } }) : Promise.resolve([]),
    ]);

    // ---- tasks
    const open = tasks.filter((t) => t.status !== 'done');
    const weekStartIso = clock.startOfWeek.toISOString();
    const weekEndIso = addDaysIso(clock.weekStart, 7, clock.tz);
    const todayTaskRows = open
      .filter((t) => t.dueDate && t.dueDate <= clock.today)
      .sort(
        (a, b) =>
          (a.dueDate ?? '').localeCompare(b.dueDate ?? '') ||
          (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) ||
          Number(a.position) - Number(b.position),
      )
      .slice(0, 8);

    // ---- prospects
    const active = prospects.filter((p) => (ACTIVE_STAGES as readonly string[]).includes(p.stage));
    const won = prospects.filter((p) => p.stage === 'won');
    const lost = prospects.filter((p) => p.stage === 'lost');
    const closed = won.length + lost.length;
    const months = lastNMonths(clock.month, 6);
    const wonByMonth = new Map(months.map((mo) => [mo, 0]));
    for (const p of won) {
      if (!p.wonAt) continue;
      const mo = localDate(p.wonAt, clock.tz).slice(0, 7);
      if (wonByMonth.has(mo)) wonByMonth.set(mo, wonByMonth.get(mo)! + Number(p.value));
    }

    // ---- follow-ups
    const startToday = clock.startOfToday.toISOString();
    const startTomorrow = clock.startOfTomorrow.toISOString();
    const upcomingRows = pendingFollowUps.slice(0, 5);

    // ---- time
    const rate = new Map(projects.filter((p) => p.hourlyRate !== null).map((p) => [p.id, Number(p.hourlyRate)]));
    // An entry without a project is billed at its task's project rate (as on invoices and timesheets).
    const orphanTaskIds = [...new Set(entries.filter((e) => !e.projectId && e.taskId).map((e) => e.taskId as string))];
    const taskProject = new Map(
      (orphanTaskIds.length ? await m.find(Task, { select: { id: true, projectId: true }, where: { userId, id: In(orphanTaskIds) } }) : []).map((t) => [t.id, t.projectId]),
    );
    let minutesThisWeek = 0;
    let billableMinutes = 0;
    let earnings = 0;
    const byDay = new Map(days.map((d) => [d, 0]));
    for (const e of entries) {
      const minutes = entryMinutes(e, now);
      const day = localDate(e.startedAt, clock.tz);
      if (byDay.has(day)) byDay.set(day, byDay.get(day)! + minutes);
      if (e.startedAt >= weekStartIso && e.startedAt < weekEndIso) {
        minutesThisWeek += minutes;
        if (e.billable) {
          billableMinutes += minutes;
          const projectId = e.projectId ?? (e.taskId ? taskProject.get(e.taskId) : null);
          earnings += (minutes / 60) * ((projectId ? rate.get(projectId) : undefined) ?? (Number(user.hourlyRate) || 0));
        }
      }
    }

    const [todayTasks, upcoming, billing] = await Promise.all([
      this.tasksService.present(userId, todayTaskRows),
      this.followUpsService.present(userId, upcomingRows),
      this.invoicesService.summary(user, now),
    ]);
    const prospectNames = new Map(prospects.map((p) => [p.id, p.name]));

    return {
      tasks: {
        total: tasks.length,
        open: open.length,
        dueToday: open.filter((t) => t.dueDate === clock.today).length,
        overdue: open.filter((t) => t.dueDate && t.dueDate < clock.today).length,
        completedThisWeek: tasks.filter((t) => t.status === 'done' && t.completedAt && t.completedAt >= weekStartIso).length,
      },
      prospects: {
        total: prospects.length,
        active: active.length,
        won: won.length,
        lost: lost.length,
        pipelineValue: round2(active.reduce((n, p) => n + Number(p.value), 0)),
        weightedValue: Math.round(active.reduce((n, p) => n + (Number(p.value) * Number(p.probability)) / 100, 0)),
        winRate: closed ? Math.round((won.length / closed) * 100) : null,
        byStage: PROSPECT_STAGES.map((stage) => {
          const rows = prospects.filter((p) => p.stage === stage);
          return { stage, count: rows.length, value: round2(rows.reduce((n, p) => n + Number(p.value), 0)) };
        }),
      },
      followUps: {
        dueToday: pendingFollowUps.filter((f) => f.dueAt >= startToday && f.dueAt < startTomorrow).length,
        overdue: pendingFollowUps.filter((f) => f.dueAt < clock.nowIso).length,
        upcoming,
      },
      time: {
        minutesThisWeek,
        billableMinutesThisWeek: billableMinutes,
        earningsThisWeek: round2(earnings),
        byDay: days.map((date) => ({ date, minutes: byDay.get(date) ?? 0 })),
      },
      revenue: {
        wonThisMonth: round2(wonByMonth.get(clock.month) ?? 0),
        wonByMonth: months.map((month) => ({ month, value: round2(wonByMonth.get(month) ?? 0) })),
        paidByMonth: billing.paidByMonth,
      },
      invoices: {
        outstanding: billing.outstanding,
        outstandingCount: billing.outstandingCount,
        overdue: billing.overdue,
        overdueCount: billing.overdueCount,
        paidThisMonth: billing.paidThisMonth,
        draftCount: billing.draftCount,
        unbilledAmount: billing.unbilled.amount,
        unbilledMinutes: billing.unbilled.minutes,
      },
      goal: incomeGoal({
        target: user.monthlyIncomeGoal,
        today: clock.today,
        collected: billing.paidThisMonth,
        outstandingInvoices: sentInvoices.map((i) => ({ total: Number(i.total), dueDate: i.dueDate })),
        openDeals: active.map((p) => ({ value: Number(p.value), probability: Number(p.probability), expectedCloseDate: p.expectedCloseDate ?? null })),
      }),
      todayTasks,
      recentActivity: recent.map((a) => ({ ...toActivityView(a), prospectName: prospectNames.get(a.prospectId) ?? '' })),
    };
  }
}

function addDaysIso(date: string, days: number, tz: string): string {
  return startOfLocalDay(addDays(date, days), tz).toISOString();
}
