import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { ProjectStatus } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf, orderCase } from '../common/utils/sql';
import { cleanText } from '../common/utils/text';
import { Invoice } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { addTombstones } from '../knowledge/tombstones';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TasksService, type TaskView } from '../tasks/tasks.service';
import { entryMinutes } from '../time-entries/time-math';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { relinkViewFilters } from '../views/view-links';
import { Project } from './project.entity';
import { CreateProjectDto, ProjectQueryDto, UpdateProjectDto } from './projects.dto';

export interface ProjectView {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  prospectId: string | null;
  prospectName: string | null;
  budget: number | null;
  hourlyRate: number | null;
  color: string;
  startDate: string | null;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
  taskCount: number;
  doneTaskCount: number;
  trackedMinutes: number;
  /** The billable part of `trackedMinutes`: what earnings and budget use are based on. */
  billableMinutes: number;
}

export const PROJECT_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[h % PROJECT_COLORS.length];
}

const num = (v: number | null) => (v === null || v === undefined ? null : Number(v));

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DbService,
    private readonly tasks: TasksService,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
  ) {}

  async present(userId: string, rows: Project[], manager: EntityManager = this.db.manager): Promise<ProjectView[]> {
    if (!rows.length) return [];
    const ids = rows.map((p) => p.id);
    const prospectIds = idsOf(rows, (p) => p.prospectId);
    const [prospects, counts, finished, running] = await Promise.all([
      prospectIds.length ? manager.find(Prospect, { select: { id: true, name: true }, where: { userId, id: In(prospectIds) } }) : [],
      manager
        .createQueryBuilder(Task, 't')
        .select('t.projectId', 'projectId')
        .addSelect('COUNT(*)', 'total')
        .addSelect(`SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END)`, 'done')
        .where('t.userId = :userId AND t.parentId IS NULL AND t.projectId IN (:...ids)', { userId, ids })
        .groupBy('t.projectId')
        .getRawMany<{ projectId: string; total: number; done: number }>(),
      manager
        .createQueryBuilder(TimeEntry, 'e')
        .select('e.projectId', 'projectId')
        .addSelect('SUM(e.minutes)', 'minutes')
        .addSelect('SUM(CASE WHEN e.billable = 1 THEN e.minutes ELSE 0 END)', 'billable')
        .where('e.userId = :userId AND e.projectId IN (:...ids) AND e.endedAt IS NOT NULL', { userId, ids })
        .groupBy('e.projectId')
        .getRawMany<{ projectId: string; minutes: number; billable: number }>(),
      manager.find(TimeEntry, { where: { userId, projectId: In(ids), endedAt: IsNull() } }),
    ]);
    const prospectName = new Map(prospects.map((p) => [p.id, p.name]));
    const countMap = new Map(counts.map((c) => [c.projectId, c]));
    const tracked = new Map<string, number>(finished.map((f) => [f.projectId, Number(f.minutes) || 0]));
    const billable = new Map<string, number>(finished.map((f) => [f.projectId, Number(f.billable) || 0]));
    for (const e of running) {
      if (!e.projectId) continue;
      tracked.set(e.projectId, (tracked.get(e.projectId) ?? 0) + entryMinutes(e));
      if (e.billable) billable.set(e.projectId, (billable.get(e.projectId) ?? 0) + entryMinutes(e));
    }
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status,
      prospectId: p.prospectId,
      prospectName: p.prospectId ? (prospectName.get(p.prospectId) ?? null) : null,
      budget: num(p.budget),
      hourlyRate: num(p.hourlyRate),
      color: p.color,
      startDate: p.startDate,
      dueDate: p.dueDate,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      taskCount: Number(countMap.get(p.id)?.total ?? 0),
      doneTaskCount: Number(countMap.get(p.id)?.done ?? 0),
      trackedMinutes: tracked.get(p.id) ?? 0,
      billableMinutes: billable.get(p.id) ?? 0,
    }));
  }

  async list(user: User, q: ProjectQueryDto): Promise<ProjectView[]> {
    const qb = this.projects.createQueryBuilder('p').where('p.userId = :userId', { userId: user.id });
    if (q.status) qb.andWhere('p.status = :status', { status: q.status });
    qb.orderBy(orderCase('p.status', ['active', 'planning', 'on_hold', 'completed', 'cancelled']), 'ASC')
      .addOrderBy('CASE WHEN p.dueDate IS NULL THEN 1 ELSE 0 END', 'ASC')
      .addOrderBy('p.dueDate', 'ASC')
      .addOrderBy('p.createdAt', 'DESC');
    return this.present(user.id, await qb.getMany());
  }

  async listForProspect(userId: string, prospectId: string): Promise<ProjectView[]> {
    return this.present(userId, await this.projects.find({ where: { userId, prospectId }, order: { createdAt: 'DESC' } }));
  }

  async get(user: User, id: string): Promise<ProjectView & { tasks: TaskView[] }> {
    const project = await findOwned(this.db.manager, Project, user.id, id, 'Project');
    const [[view], tasks] = await Promise.all([this.present(user.id, [project]), this.tasks.listLinked(user.id, { projectId: project.id })]);
    return { ...view, tasks };
  }

  private checkDates(startDate: string | null, dueDate: string | null) {
    if (startDate && dueDate && dueDate < startDate) throw new BadRequestException('dueDate must be on or after startDate');
  }

  async create(user: User, dto: CreateProjectDto): Promise<ProjectView> {
    return this.db.write(async (m) => {
      if (dto.prospectId) await findOwned(m, Prospect, user.id, dto.prospectId, 'Prospect');
      this.checkDates(dto.startDate ?? null, dto.dueDate ?? null);
      const project = m.create(Project, {
        userId: user.id,
        name: dto.name.trim(),
        description: cleanText(dto.description),
        status: dto.status ?? 'active',
        prospectId: dto.prospectId ?? null,
        budget: dto.budget ?? null,
        hourlyRate: dto.hourlyRate ?? null,
        color: (dto.color ?? colorFor(dto.name)).toLowerCase(),
        startDate: dto.startDate ?? null,
        dueDate: dto.dueDate ?? null,
      });
      await m.save(project);
      return (await this.present(user.id, [project], m))[0];
    });
  }

  async update(user: User, id: string, dto: UpdateProjectDto): Promise<ProjectView> {
    return this.db.write(async (m) => {
      const p = await findOwned(m, Project, user.id, id, 'Project');
      if (dto.prospectId) await findOwned(m, Prospect, user.id, dto.prospectId, 'Prospect');
      if (dto.name !== undefined) p.name = dto.name.trim();
      if (dto.description !== undefined) p.description = cleanText(dto.description);
      if (dto.status !== undefined) p.status = dto.status;
      if (dto.prospectId !== undefined) p.prospectId = dto.prospectId;
      if (dto.budget !== undefined) p.budget = dto.budget;
      if (dto.hourlyRate !== undefined) p.hourlyRate = dto.hourlyRate;
      if (dto.color !== undefined) p.color = dto.color.toLowerCase();
      if (dto.startDate !== undefined) p.startDate = dto.startDate;
      if (dto.dueDate !== undefined) p.dueDate = dto.dueDate;
      this.checkDates(p.startDate, p.dueDate);
      p.updatedAt = new Date().toISOString();
      await m.save(p);
      return (await this.present(user.id, [p], m))[0];
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const p = await findOwned(m, Project, user.id, id, 'Project');
      const now = new Date().toISOString();
      await m.update(Task, { userId: user.id, projectId: p.id }, { projectId: null, updatedAt: now });
      await m.update(KnowledgeDoc, { userId: user.id, projectId: p.id }, { projectId: null, updatedAt: now });
      await m.update(TimeEntry, { userId: user.id, projectId: p.id }, { projectId: null });
      await m.update(Invoice, { userId: user.id, projectId: p.id }, { projectId: null });
      await relinkViewFilters(m, user.id, 'projectId', p.id, null);
      await m.delete(Project, { userId: user.id, id: p.id });
      await addTombstones(m, user.id, 'project', [p.id]);
    });
    return { ok: true };
  }
}

