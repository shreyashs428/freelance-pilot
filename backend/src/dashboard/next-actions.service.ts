import { Injectable } from '@nestjs/common';
import { In, IsNull, Not } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { localClock } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { InvoicesService } from '../invoices/invoices.service';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { computeNextActions, type NextActionsView } from './next-actions';

/** Gathers the rows the next-actions rules need (one round of parallel queries) and ranks them. */
@Injectable()
export class NextActionsService {
  constructor(
    private readonly db: DbService,
    private readonly invoices: InvoicesService,
  ) {}

  async get(user: User, limit = 8, now: Date = new Date()): Promise<NextActionsView> {
    const m = this.db.manager;
    const userId = user.id;
    const clock = localClock(user.timezone, now);
    const [invoiceRows, followUps, tasks, prospects, unbilled, running, projects] = await Promise.all([
      this.invoices.list(user, {}),
      m.find(FollowUp, { where: { userId, done: false }, order: { dueAt: 'ASC' } }),
      m.find(Task, { where: { userId, parentId: IsNull(), status: Not('done') } }),
      m.find(Prospect, { where: { userId } }),
      this.invoices.unbilled(user, { entries: false }),
      m.findOne(TimeEntry, { where: { userId, endedAt: IsNull() } }),
      m.find(Project, { where: { userId, status: 'active' } }),
    ]);

    const prospectName = new Map(prospects.map((p) => [p.id, p.name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const pendingFollowUp = new Set(followUps.map((f) => f.prospectId));
    const openByProject = new Map<string, number>();
    for (const t of tasks) if (t.projectId) openByProject.set(t.projectId, (openByProject.get(t.projectId) ?? 0) + 1);

    let runningTimer: Parameters<typeof computeNextActions>[0]['runningTimer'] = null;
    if (running) {
      const task = running.taskId ? await m.findOne(Task, { select: { id: true, title: true }, where: { userId, id: running.taskId } }) : null;
      let project = running.projectId ? projectName.get(running.projectId) : undefined;
      if (running.projectId && project === undefined) {
        project = (await m.findOne(Project, { select: { id: true, name: true }, where: { userId, id: In([running.projectId]) } }))?.name;
      }
      runningTimer = { id: running.id, description: running.description, startedAt: running.startedAt, taskTitle: task?.title ?? null, projectName: project ?? null };
    }

    const items = computeNextActions(
      {
        today: clock.today,
        nowIso: clock.nowIso,
        currency: user.currency,
        invoices: invoiceRows
          .filter((i) => i.status === 'overdue' || i.status === 'draft')
          .map((i) => ({ id: i.id, number: i.number, status: i.status, clientName: i.clientCompany || i.clientName, amountDue: i.amountDue, total: i.total, daysOverdue: i.daysOverdue, createdAt: i.createdAt, currency: i.currency })),
        followUps: followUps.map((f) => ({ id: f.id, prospectId: f.prospectId, prospectName: prospectName.get(f.prospectId) ?? 'a prospect', title: f.title, dueAt: f.dueAt })),
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, priority: t.priority, dueDate: t.dueDate, projectName: t.projectId ? (projectName.get(t.projectId) ?? null) : null })),
        prospects: prospects.map((p) => ({
          id: p.id,
          name: p.name,
          company: p.company,
          stage: p.stage,
          value: Number(p.value),
          lastContactedAt: p.lastContactedAt,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          hasPendingFollowUp: pendingFollowUp.has(p.id),
          expectedCloseDate: p.expectedCloseDate,
        })),
        unbilled: unbilled.groups.map((g) => ({ projectId: g.projectId, projectName: g.projectName, prospectName: g.prospectName, minutes: g.minutes, amount: g.amount, oldestStartedAt: g.oldestStartedAt })),
        runningTimer,
        projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status, dueDate: p.dueDate, openTaskCount: openByProject.get(p.id) ?? 0 })),
      },
      limit,
    );
    return { generatedAt: clock.nowIso, items };
  }
}
