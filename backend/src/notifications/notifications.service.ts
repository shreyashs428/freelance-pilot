import { Injectable } from '@nestjs/common';
import { In, IsNull, LessThanOrEqual, LessThan, Not } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { addDays, localClock, startOfLocalDay } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { InvoicesService } from '../invoices/invoices.service';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { entryMinutes } from '../time-entries/time-math';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { NotificationRead } from './notification-read.entity';
import { buildNotifications, PROJECT_DUE_DAYS, type NotificationItem } from './notifications';

export interface NotificationFeed {
  generatedAt: string;
  unread: number;
  items: NotificationItem[];
}

/** Read markers older than this whose notification no longer exists are dropped. */
const READ_RETENTION_DAYS = 30;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DbService,
    private readonly invoices: InvoicesService,
  ) {}

  async feed(user: User, now: Date = new Date()): Promise<NotificationFeed> {
    const m = this.db.manager;
    const userId = user.id;
    const clock = localClock(user.timezone, now);
    const [tasks, followUps, overdueInvoices, running, projects, reads] = await Promise.all([
      m.find(Task, { where: { userId, parentId: IsNull(), status: Not('done'), dueDate: LessThanOrEqual(clock.today) } }),
      m.find(FollowUp, { where: { userId, done: false, dueAt: LessThan(clock.startOfTomorrow.toISOString()) }, order: { dueAt: 'ASC' } }),
      this.invoices.list(user, { status: 'overdue' }),
      m.findOne(TimeEntry, { where: { userId, endedAt: IsNull() } }),
      m.find(Project, { where: { userId, status: In(['planning', 'active']) } }),
      m.find(NotificationRead, { select: { key: true }, where: { userId } }),
    ]);
    const projectIds = [...new Set(tasks.map((t) => t.projectId).filter((v): v is string => !!v))];
    const prospectIds = [...new Set(followUps.map((f) => f.prospectId))];
    const [taskProjects, prospects, timerTask] = await Promise.all([
      projectIds.length ? m.find(Project, { select: { id: true, name: true }, where: { userId, id: In(projectIds) } }) : [],
      prospectIds.length ? m.find(Prospect, { select: { id: true, name: true, company: true }, where: { userId, id: In(prospectIds) } }) : [],
      running?.taskId ? m.findOne(Task, { select: { id: true, title: true }, where: { userId, id: running.taskId } }) : null,
    ]);
    const projectName = new Map(taskProjects.map((p) => [p.id, p.name]));
    const prospectName = new Map(prospects.map((p) => [p.id, p.company ? `${p.name} (${p.company})` : p.name]));

    const built = buildNotifications({
      today: clock.today,
      nowIso: clock.nowIso,
      startOf: (date) => startOfLocalDay(date, clock.tz).toISOString(),
      currency: user.currency,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate, projectName: t.projectId ? (projectName.get(t.projectId) ?? null) : null })),
      followUps: followUps.map((f) => ({ id: f.id, title: f.title, dueAt: f.dueAt, prospectId: f.prospectId, prospectName: prospectName.get(f.prospectId) ?? 'a prospect' })),
      invoices: overdueInvoices.map((i) => ({ id: i.id, number: i.number, dueDate: i.dueDate, clientName: i.clientCompany || i.clientName, amountDue: i.amountDue, daysOverdue: i.daysOverdue, currency: i.currency })),
      runningTimer: running
        ? { id: running.id, label: timerTask?.title ?? running.description ?? 'Untitled work', startedAt: running.startedAt, minutes: entryMinutes(running, now) }
        : null,
      projects: projects
        .filter((p) => p.dueDate && p.dueDate <= addDays(clock.today, PROJECT_DUE_DAYS))
        .map((p) => ({ id: p.id, name: p.name, dueDate: p.dueDate })),
    });
    const readKeys = new Set(reads.map((r) => r.key));
    const items = built.map((n) => ({ ...n, read: readKeys.has(n.id) }));
    items.sort((a, b) => Number(a.read) - Number(b.read));
    return { generatedAt: clock.nowIso, unread: items.filter((i) => !i.read).length, items };
  }

  /** Marks the given notifications (or every current one) read and returns the new feed. */
  async markRead(user: User, dto: { ids?: string[]; all?: boolean }): Promise<NotificationFeed> {
    const current = await this.feed(user);
    const currentKeys = new Set(current.items.map((i) => i.id));
    const keys = dto.all ? [...currentKeys] : [...new Set(dto.ids ?? [])].filter((k) => currentKeys.has(k));
    const now = new Date().toISOString();
    await this.db.write(async (m) => {
      if (keys.length) {
        const existing = new Set((await m.find(NotificationRead, { select: { key: true }, where: { userId: user.id, key: In(keys) } })).map((r) => r.key));
        const fresh = keys.filter((k) => !existing.has(k)).map((key) => m.create(NotificationRead, { userId: user.id, key, readAt: now }));
        for (let i = 0; i < fresh.length; i += 200) await m.insert(NotificationRead, fresh.slice(i, i + 200));
      }
      // Housekeeping: forget old markers of notifications that no longer exist.
      const cutoff = new Date(Date.now() - READ_RETENTION_DAYS * 86_400_000).toISOString();
      const stale = await m.find(NotificationRead, { select: { id: true, key: true }, where: { userId: user.id, readAt: LessThan(cutoff) } });
      const drop = stale.filter((r) => !currentKeys.has(r.key)).map((r) => r.id);
      if (drop.length) await m.delete(NotificationRead, { userId: user.id, id: In(drop) });
    });
    return this.feed(user);
  }

  /** Marks notifications unread again. */
  async markUnread(user: User, ids: string[]): Promise<NotificationFeed> {
    if (ids.length) await this.db.write((m) => m.delete(NotificationRead, { userId: user.id, key: In([...new Set(ids)]) }));
    return this.feed(user);
  }
}
