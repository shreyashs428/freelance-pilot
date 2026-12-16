import { BadRequestException, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import { idsOf } from '../common/utils/sql';
import { addDays, localClock, safeTimezone, startOfLocalDay } from '../common/utils/time';
import { Invoice } from '../invoices/invoice.entity';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { TimesheetQueryDto } from './reports.dto';
import { buildTimesheet, daysBetween, MAX_TIMESHEET_DAYS, type Timesheet } from './timesheet';

export interface TimesheetView extends Timesheet {
  currency: string;
  filters: { projectId: string | null; prospectId: string | null; billable: 'all' | 'billable' | 'non_billable' };
  project: { id: string; name: string } | null;
  client: { id: string; name: string; company: string | null } | null;
  /** For the printed header. */
  freelancer: { name: string; businessName: string | null; email: string };
}

@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService) {}

  /** Finished time entries in a local-date range, grouped for a client-ready timesheet. */
  async timesheet(user: User, q: TimesheetQueryDto, now: Date = new Date()): Promise<TimesheetView> {
    const tz = safeTimezone(user.timezone);
    const from = q.from ?? localClock(tz, now).weekStart;
    const to = q.to ?? addDays(from, 6);
    if (to < from) throw new BadRequestException('to must be on or after from');
    if (daysBetween(from, to).length > MAX_TIMESHEET_DAYS) throw new BadRequestException(`A timesheet covers at most ${MAX_TIMESHEET_DAYS} days`);
    const billable = q.billable ?? 'all';
    const m = this.db.manager;
    const project = q.projectId ? await findOwned(m, Project, user.id, q.projectId, 'Project') : null;
    const client = q.prospectId ? await findOwned(m, Prospect, user.id, q.prospectId, 'Prospect') : null;

    const qb = m
      .createQueryBuilder(TimeEntry, 'e')
      .where('e.userId = :userId AND e.endedAt IS NOT NULL', { userId: user.id })
      .andWhere('e.startedAt >= :start AND e.startedAt < :end', {
        start: startOfLocalDay(from, tz).toISOString(),
        end: startOfLocalDay(addDays(to, 1), tz).toISOString(),
      })
      .orderBy('e.startedAt', 'ASC');
    if (project) qb.andWhere('e.projectId = :projectId', { projectId: project.id });
    if (client)
      qb.andWhere(
        `(e.projectId IN (SELECT p.id FROM projects p WHERE p.userId = :userId AND p.prospectId = :prospectId)
          OR e.taskId IN (SELECT t.id FROM tasks t WHERE t.userId = :userId AND t.prospectId = :prospectId))`,
        { prospectId: client.id },
      );
    if (billable !== 'all') qb.andWhere('e.billable = :b', { b: billable === 'billable' ? 1 : 0 });
    const rows = await qb.getMany();

    const taskIds = idsOf(rows, (e) => e.taskId);
    const tasks = taskIds.length ? await m.find(Task, { select: { id: true, title: true, projectId: true, prospectId: true }, where: { userId: user.id, id: In(taskIds) } }) : [];
    const projectIds = [...new Set([...idsOf(rows, (e) => e.projectId), ...idsOf(tasks, (t) => t.projectId)])];
    const projects = projectIds.length
      ? await m.find(Project, { select: { id: true, name: true, color: true, hourlyRate: true, prospectId: true }, where: { userId: user.id, id: In(projectIds) } })
      : [];
    const prospectIds = [...new Set([...idsOf(projects, (p) => p.prospectId), ...idsOf(tasks, (t) => t.prospectId)])];
    const invoiceIds = idsOf(rows, (e) => e.invoiceId);
    const [prospects, invoices] = await Promise.all([
      prospectIds.length ? m.find(Prospect, { select: { id: true, name: true, company: true }, where: { userId: user.id, id: In(prospectIds) } }) : [],
      invoiceIds.length ? m.find(Invoice, { select: { id: true, number: true }, where: { userId: user.id, id: In(invoiceIds) } }) : [],
    ]);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const prospectMap = new Map(prospects.map((p) => [p.id, p]));
    const invoiceMap = new Map(invoices.map((v) => [v.id, v.number]));
    const defaultRate = Number(user.hourlyRate) || 0;

    const sheet = buildTimesheet(
      rows.map((e) => {
        const task = e.taskId ? taskMap.get(e.taskId) : undefined;
        const proj = projectMap.get(e.projectId ?? task?.projectId ?? '');
        const prospectId = proj?.prospectId ?? task?.prospectId ?? null;
        const pr = prospectId ? prospectMap.get(prospectId) : undefined;
        return {
          id: e.id,
          startedAt: e.startedAt,
          endedAt: e.endedAt as string,
          minutes: Number(e.minutes) || 0,
          description: e.description,
          billable: !!e.billable,
          taskId: e.taskId,
          taskTitle: task?.title ?? null,
          projectId: proj?.id ?? null,
          projectName: proj?.name ?? null,
          projectColor: proj?.color ?? null,
          clientName: pr ? (pr.company ?? pr.name) : null,
          rate: proj?.hourlyRate !== null && proj?.hourlyRate !== undefined ? Number(proj.hourlyRate) : defaultRate,
          invoiceNumber: e.invoiceId ? (invoiceMap.get(e.invoiceId) ?? null) : null,
        };
      }),
      from,
      to,
      tz,
    );
    return {
      ...sheet,
      currency: user.currency,
      filters: { projectId: project?.id ?? null, prospectId: client?.id ?? null, billable },
      project: project ? { id: project.id, name: project.name } : null,
      client: client ? { id: client.id, name: client.name, company: client.company ?? null } : null,
      freelancer: { name: user.name, businessName: user.businessName ?? null, email: user.email },
    };
  }
}
