import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { assertAllOwned, findOwned } from '../common/database/owned';
import { ACTIVE_STAGES, CONTACT_ACTIVITY_TYPES, PROSPECT_STAGES, STAGE_PROBABILITY, type ProspectStage } from '../common/enums';
import type { OkResponse } from '../common/types';
import { orderCase, whereContains } from '../common/utils/sql';
import { cleanText, normalizeTags } from '../common/utils/text';
import { localDate, parseUserTimestamp, safeTimezone } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { FollowUpsService, type FollowUpView } from '../follow-ups/follow-ups.service';
import { Invoice } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { addTombstones } from '../knowledge/tombstones';
import { Project } from '../projects/project.entity';
import { ProjectsService, type ProjectView } from '../projects/projects.service';
import { Task } from '../tasks/task.entity';
import { TasksService, type TaskView } from '../tasks/tasks.service';
import { User } from '../users/user.entity';
import { relinkViewFilters } from '../views/view-links';
import { Activity } from './activity.entity';
import { computeLeadScore, median } from './lead-score';
import { Prospect } from './prospect.entity';
import { findDuplicateGroups, mergeRecords, type DuplicateReason, type MergeRecord } from './merge';
import { computePipelineAnalytics, parseStageChange, type PipelineAnalytics, type StageChange } from './pipeline-analytics';
import { AnalyticsQueryDto, CreateActivityDto, CreateProspectDto, MergeProspectDto, ProspectQueryDto, ReorderProspectsDto, UpdateProspectDto } from './prospects.dto';
import { daysBetween, detectStale, type StaleInfo } from './stale';

export interface ProspectView {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  source: Prospect['source'];
  stage: ProspectStage;
  value: number;
  probability: number;
  tags: string[];
  notes: string | null;
  lastContactedAt: string | null;
  lostReason: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  score: number;
  nextFollowUpAt: string | null;
  openTaskCount: number;
  // Round 4
  expectedCloseDate: string | null;
  stageChangedAt: string;
  daysInStage: number;
  stale: StaleInfo | null;
}

export interface DuplicateGroupView {
  reason: DuplicateReason;
  label: string;
  prospects: ProspectView[];
}

export interface ActivityView {
  id: string;
  prospectId: string;
  type: Activity['type'];
  content: string;
  occurredAt: string;
  createdAt: string;
}

export interface ProspectDetailView extends ProspectView {
  activities: ActivityView[];
  followUps: FollowUpView[];
  tasks: TaskView[];
  projects: ProjectView[];
}

export const STAGE_ORDER = (alias: string) => orderCase(`${alias}.stage`, PROSPECT_STAGES);
const STAGE_LABEL = (s: ProspectStage) => s.charAt(0).toUpperCase() + s.slice(1);

export function toActivityView(a: Activity): ActivityView {
  return { id: a.id, prospectId: a.prospectId, type: a.type, content: a.content, occurredAt: a.occurredAt, createdAt: a.createdAt };
}

@Injectable()
export class ProspectsService {
  constructor(
    private readonly db: DbService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly followUps: FollowUpsService,
    @InjectRepository(Prospect) private readonly prospects: Repository<Prospect>,
    @InjectRepository(Activity) private readonly activities: Repository<Activity>,
  ) {}

  // ------------------------------------------------------------------ presentation

  /** Adds `score`, `nextFollowUpAt`, `openTaskCount` using grouped queries (no N+1). */
  async present(userId: string, rows: Prospect[], manager: EntityManager = this.db.manager): Promise<ProspectView[]> {
    if (!rows.length) return [];
    const ids = rows.map((p) => p.id);
    const now = new Date();
    const nowIso = now.toISOString();
    const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    const [acts, fus, openTasks, values, owner] = await Promise.all([
      manager
        .createQueryBuilder(Activity, 'a')
        .select('a.prospectId', 'prospectId')
        .addSelect('COUNT(*)', 'n')
        .where(`a.userId = :userId AND a.prospectId IN (:...ids) AND a.type != 'stage_change' AND a.occurredAt >= :since30 AND a.occurredAt <= :now`, {
          userId,
          ids,
          since30,
          now: nowIso,
        })
        .groupBy('a.prospectId')
        .getRawMany<{ prospectId: string; n: number }>(),
      manager
        .createQueryBuilder(FollowUp, 'f')
        .select('f.prospectId', 'prospectId')
        .addSelect('MIN(f.dueAt)', 'next')
        .addSelect('SUM(CASE WHEN f.dueAt < :now THEN 1 ELSE 0 END)', 'overdue')
        .addSelect('SUM(CASE WHEN f.dueAt >= :now THEN 1 ELSE 0 END)', 'upcoming')
        .where('f.userId = :userId AND f.done = 0 AND f.prospectId IN (:...ids)', { userId, ids, now: nowIso })
        .groupBy('f.prospectId')
        .getRawMany<{ prospectId: string; next: string; overdue: number; upcoming: number }>(),
      manager
        .createQueryBuilder(Task, 't')
        .select('t.prospectId', 'prospectId')
        .addSelect('COUNT(*)', 'n')
        .where(`t.userId = :userId AND t.parentId IS NULL AND t.status != 'done' AND t.prospectId IN (:...ids)`, { userId, ids })
        .groupBy('t.prospectId')
        .getRawMany<{ prospectId: string; n: number }>(),
      manager.find(Prospect, { select: { id: true, value: true }, where: { userId, stage: Not('lost') } }),
      manager.findOne(User, { select: { id: true, timezone: true }, where: { id: userId } }),
    ]);
    const today = localDate(now, safeTimezone(owner?.timezone));
    const medianValue = median(values.map((v) => Number(v.value)));
    const actMap = new Map(acts.map((a) => [a.prospectId, Number(a.n)]));
    const fuMap = new Map(fus.map((f) => [f.prospectId, f]));
    const taskMap = new Map(openTasks.map((t) => [t.prospectId, Number(t.n)]));
    return rows.map((p) => {
      const fu = fuMap.get(p.id);
      const score = computeLeadScore(
        {
          stage: p.stage,
          value: Number(p.value),
          lastContactedAt: p.lastContactedAt,
          recentActivityCount: actMap.get(p.id) ?? 0,
          hasUpcomingFollowUp: Number(fu?.upcoming ?? 0) > 0,
          overdueFollowUps: Number(fu?.overdue ?? 0),
          medianValue,
        },
        now,
      );
      return {
        id: p.id,
        name: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        website: p.website,
        source: p.source,
        stage: p.stage,
        value: Number(p.value),
        probability: Number(p.probability),
        tags: p.tags ?? [],
        notes: p.notes,
        lastContactedAt: p.lastContactedAt,
        lostReason: p.lostReason,
        position: Number(p.position),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        score,
        nextFollowUpAt: fu?.next ?? null,
        openTaskCount: taskMap.get(p.id) ?? 0,
        expectedCloseDate: p.expectedCloseDate ?? null,
        stageChangedAt: p.stageChangedAt ?? p.createdAt,
        daysInStage: daysBetween(p.stageChangedAt ?? p.createdAt, now),
        stale: detectStale(
          {
            stage: p.stage,
            createdAt: p.createdAt,
            lastContactedAt: p.lastContactedAt,
            stageChangedAt: p.stageChangedAt,
            expectedCloseDate: p.expectedCloseDate ?? null,
            hasUpcomingFollowUp: Number(fu?.upcoming ?? 0) > 0,
          },
          now,
          today,
        ),
      };
    });
  }

  // ------------------------------------------------------------------ queries

  async list(user: User, q: ProspectQueryDto): Promise<ProspectView[]> {
    const qb = this.prospects.createQueryBuilder('p').where('p.userId = :userId', { userId: user.id });
    if (q.stage) qb.andWhere('p.stage = :stage', { stage: q.stage });
    if (q.source) qb.andWhere('p.source = :source', { source: q.source });
    whereContains(qb, ['p.name', 'p.company', 'p.email', 'p.notes', 'p.tags'], q.q);
    if (q.stale) qb.andWhere('p.stage IN (:...active)', { active: ACTIVE_STAGES });
    qb.orderBy(STAGE_ORDER('p'), 'ASC').addOrderBy('p.position', 'ASC').addOrderBy('p.createdAt', 'ASC');
    const views = await this.present(user.id, await qb.getMany());
    return q.stale ? views.filter((v) => v.stale) : views;
  }

  /** Round 4: funnel, stage velocity, win rate by source, forecast, lost reasons and stale deals. */
  async analytics(user: User, q: AnalyticsQueryDto): Promise<PipelineAnalytics> {
    const m = this.db.manager;
    const [rows, acts] = await Promise.all([
      m.find(Prospect, { where: { userId: user.id } }),
      m.find(Activity, { select: { prospectId: true, content: true, occurredAt: true }, where: { userId: user.id, type: 'stage_change' } }),
    ]);
    const views = new Map((await this.present(user.id, rows)).map((v) => [v.id, v]));
    const changes: StageChange[] = [];
    for (const a of acts) {
      const parsed = parseStageChange(a.content);
      if (parsed) changes.push({ prospectId: a.prospectId, ...parsed, at: a.occurredAt });
    }
    return computePipelineAnalytics({
      prospects: rows.map((p) => ({
        id: p.id,
        name: p.name,
        company: p.company,
        stage: p.stage,
        source: p.source,
        value: Number(p.value),
        probability: Number(p.probability),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        wonAt: p.wonAt,
        stageChangedAt: p.stageChangedAt,
        expectedCloseDate: p.expectedCloseDate,
        lastContactedAt: p.lastContactedAt,
        lostReason: p.lostReason,
        hasUpcomingFollowUp: !!views.get(p.id)?.nextFollowUpAt && views.get(p.id)!.nextFollowUpAt! >= new Date().toISOString(),
      })),
      changes,
      now: new Date(),
      tz: safeTimezone(user.timezone),
      months: q.months ?? 12,
    });
  }

  /** Round 4: groups of prospects that are probably the same person. */
  async duplicates(user: User): Promise<DuplicateGroupView[]> {
    const rows = await this.prospects.find({ where: { userId: user.id }, order: { createdAt: 'ASC' } });
    const groups = findDuplicateGroups(rows);
    if (!groups.length) return [];
    const views = new Map((await this.present(user.id, rows.filter((r) => groups.some((g) => g.ids.includes(r.id))))).map((v) => [v.id, v]));
    return groups.map((g) => ({ reason: g.reason, label: g.label, prospects: g.ids.map((id) => views.get(id)!).filter(Boolean) }));
  }

  /**
   * Round 4: merges `sourceId` into `targetId` in one transaction. Fields follow `mergeRecords`
   * (explicit choices, else the target's value unless empty); activities, follow-ups, tasks,
   * projects, documents and invoices move to the target; a note records the merge; the source
   * is deleted (tombstoned for the RAG index).
   */
  async merge(user: User, targetId: string, dto: MergeProspectDto): Promise<ProspectDetailView> {
    if (targetId === dto.sourceId) throw new BadRequestException('A prospect cannot be merged into itself');
    await this.db.write(async (m) => {
      const target = await findOwned(m, Prospect, user.id, targetId, 'Prospect');
      const source = await findOwned(m, Prospect, user.id, dto.sourceId, 'Prospect');
      const toRecord = (p: Prospect): MergeRecord => ({
        name: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        website: p.website,
        source: p.source,
        stage: p.stage,
        value: Number(p.value),
        probability: Number(p.probability),
        expectedCloseDate: p.expectedCloseDate,
        lostReason: p.lostReason,
        tags: p.tags ?? [],
        notes: p.notes,
        lastContactedAt: p.lastContactedAt,
        createdAt: p.createdAt,
      });
      const merged = mergeRecords(toRecord(target), toRecord(source), dto.fields ?? {});
      const now = new Date().toISOString();
      const stageFromSource = merged.stage !== target.stage;
      Object.assign(target, { ...merged, notes: merged.notes ? merged.notes.slice(0, 20000) : null, updatedAt: now });
      if (stageFromSource) {
        target.stageChangedAt = source.stageChangedAt ?? source.createdAt;
        target.wonAt = merged.stage === 'won' ? (source.wonAt ?? now) : null;
        target.position = await this.nextPosition(m, user.id, merged.stage);
      }
      const where = { userId: user.id, prospectId: source.id };
      await m.update(Activity, where, { prospectId: target.id });
      await m.update(FollowUp, where, { prospectId: target.id });
      await m.update(Task, where, { prospectId: target.id, updatedAt: now });
      await m.update(Project, where, { prospectId: target.id, updatedAt: now });
      await m.update(KnowledgeDoc, where, { prospectId: target.id, updatedAt: now });
      await m.update(Invoice, where, { prospectId: target.id });
      await relinkViewFilters(m, user.id, 'prospectId', source.id, target.id);
      await m.save(
        m.create(Activity, {
          userId: user.id,
          prospectId: target.id,
          type: 'note',
          content: `Merged duplicate ${source.name}${source.company ? ` (${source.company})` : ''} into this prospect: its activities, follow-ups, tasks, projects, documents and invoices moved here.`,
          occurredAt: now,
          createdAt: now,
        }),
      );
      await m.save(target);
      await m.delete(Prospect, { userId: user.id, id: source.id });
      await addTombstones(m, user.id, 'prospect', [source.id]);
    });
    return this.get(user, targetId);
  }

  async get(user: User, id: string): Promise<ProspectDetailView> {
    const p = await findOwned(this.db.manager, Prospect, user.id, id, 'Prospect');
    const [[view], activities, followUps, tasks, projects] = await Promise.all([
      this.present(user.id, [p]),
      this.listActivitiesRaw(user.id, p.id),
      this.followUps.listForProspect(user.id, p.id),
      this.tasks.listLinked(user.id, { prospectId: p.id }),
      this.projects.listForProspect(user.id, p.id),
    ]);
    return { ...view, activities: activities.map(toActivityView), followUps, tasks, projects };
  }

  private listActivitiesRaw(userId: string, prospectId: string): Promise<Activity[]> {
    return this.activities.find({ where: { userId, prospectId }, order: { occurredAt: 'DESC', createdAt: 'DESC' } });
  }

  async listActivities(user: User, prospectId: string): Promise<ActivityView[]> {
    const p = await findOwned(this.db.manager, Prospect, user.id, prospectId, 'Prospect');
    return (await this.listActivitiesRaw(user.id, p.id)).map(toActivityView);
  }

  // ------------------------------------------------------------------ writes

  private async nextPosition(m: EntityManager, userId: string, stage: ProspectStage): Promise<number> {
    const row = await m
      .createQueryBuilder(Prospect, 'p')
      .select('MAX(p.position)', 'max')
      .where('p.userId = :userId AND p.stage = :stage', { userId, stage })
      .getRawOne<{ max: number | null }>();
    return row?.max === null || row?.max === undefined ? 0 : Math.floor(Number(row.max)) + 1;
  }

  /**
   * Shared side effects of a stage change (PATCH and reorder): logs a `stage_change` activity,
   * applies the stage's default probability unless one was given, maintains `wonAt`, and clears
   * `lostReason` when the prospect leaves `lost`.
   */
  private async applyStageChange(m: EntityManager, p: Prospect, to: ProspectStage, opts: { probability?: number; lostReason?: string | null }) {
    const from = p.stage;
    if (from === to) return;
    const now = new Date().toISOString();
    p.stage = to;
    p.stageChangedAt = now;
    p.probability = opts.probability ?? STAGE_PROBABILITY[to];
    if (to === 'won') p.wonAt = now;
    else if (from === 'won') p.wonAt = null;
    if (to !== 'lost' && opts.lostReason === undefined) p.lostReason = null;
    const reason = to === 'lost' && (opts.lostReason ?? p.lostReason) ? ` — reason: ${opts.lostReason ?? p.lostReason}` : '';
    await m.save(
      m.create(Activity, {
        userId: p.userId,
        prospectId: p.id,
        type: 'stage_change',
        content: `Stage changed from ${STAGE_LABEL(from)} to ${STAGE_LABEL(to)}${reason}`,
        occurredAt: now,
        createdAt: now,
      }),
    );
  }

  async create(user: User, dto: CreateProspectDto): Promise<ProspectView> {
    return this.db.write(async (m) => (await this.present(user.id, [await this.createIn(m, user, dto)], m))[0]);
  }

  /** Inserts a prospect inside an open transaction (also used by CSV import). */
  async createIn(m: EntityManager, user: User, dto: CreateProspectDto): Promise<Prospect> {
    const stage = dto.stage ?? 'lead';
    const now = new Date().toISOString();
    const p = m.create(Prospect, {
      userId: user.id,
      name: dto.name.trim(),
      company: cleanText(dto.company),
      email: dto.email ? dto.email.trim().toLowerCase() : null,
      phone: cleanText(dto.phone),
      website: cleanText(dto.website),
      source: dto.source ?? 'other',
      stage,
      value: dto.value ?? 0,
      probability: dto.probability ?? STAGE_PROBABILITY[stage],
      tags: normalizeTags(dto.tags),
      notes: cleanText(dto.notes),
      lastContactedAt: null,
      lostReason: stage === 'lost' ? cleanText(dto.lostReason) : null,
      position: await this.nextPosition(m, user.id, stage),
      wonAt: stage === 'won' ? now : null,
      expectedCloseDate: dto.expectedCloseDate ?? null,
      stageChangedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await m.save(p);
    return p;
  }

  async update(user: User, id: string, dto: UpdateProspectDto): Promise<ProspectView> {
    return this.db.write(async (m) => {
      const p = await findOwned(m, Prospect, user.id, id, 'Prospect');
      await this.updateIn(m, user, p, dto);
      return (await this.present(user.id, [p], m))[0];
    });
  }

  /** Applies a patch inside an open transaction (also used by CSV import). */
  async updateIn(m: EntityManager, user: User, p: Prospect, dto: UpdateProspectDto): Promise<Prospect> {
    if (dto.name !== undefined) p.name = dto.name.trim();
    if (dto.company !== undefined) p.company = cleanText(dto.company);
    if (dto.email !== undefined) p.email = dto.email ? dto.email.trim().toLowerCase() : null;
    if (dto.phone !== undefined) p.phone = cleanText(dto.phone);
    if (dto.website !== undefined) p.website = cleanText(dto.website);
    if (dto.source !== undefined) p.source = dto.source;
    if (dto.value !== undefined) p.value = dto.value;
    if (dto.tags !== undefined) p.tags = normalizeTags(dto.tags);
    if (dto.notes !== undefined) p.notes = cleanText(dto.notes);
    if (dto.lostReason !== undefined) p.lostReason = cleanText(dto.lostReason);
    if (dto.expectedCloseDate !== undefined) p.expectedCloseDate = dto.expectedCloseDate ?? null;
    if (dto.stage !== undefined && dto.stage !== p.stage) {
      await this.applyStageChange(m, p, dto.stage, { probability: dto.probability, lostReason: dto.lostReason });
      p.position = await this.nextPosition(m, user.id, dto.stage);
    } else if (dto.probability !== undefined) {
      p.probability = dto.probability;
    }
    p.updatedAt = new Date().toISOString();
    await m.save(p);
    return p;
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const p = await findOwned(m, Prospect, user.id, id, 'Prospect');
      const now = new Date().toISOString();
      const acts = await m.find(Activity, { select: { id: true }, where: { userId: user.id, prospectId: p.id } });
      await m.delete(Activity, { userId: user.id, prospectId: p.id });
      await m.delete(FollowUp, { userId: user.id, prospectId: p.id });
      await m.update(Task, { userId: user.id, prospectId: p.id }, { prospectId: null, updatedAt: now });
      await m.update(Project, { userId: user.id, prospectId: p.id }, { prospectId: null, updatedAt: now });
      await m.update(KnowledgeDoc, { userId: user.id, prospectId: p.id }, { prospectId: null, updatedAt: now });
      // Invoices keep their client snapshot (name, company, email) and simply lose the link.
      await m.update(Invoice, { userId: user.id, prospectId: p.id }, { prospectId: null });
      await relinkViewFilters(m, user.id, 'prospectId', p.id, null);
      await m.delete(Prospect, { userId: user.id, id: p.id });
      await addTombstones(m, user.id, 'activity', acts.map((a) => a.id));
      await addTombstones(m, user.id, 'prospect', [p.id]);
    });
    return { ok: true };
  }

  async reorder(user: User, dto: ReorderProspectsDto): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const rows = await assertAllOwned(m, Prospect, user.id, dto.items.map((i) => i.id), 'Prospect');
      const byId = new Map(rows.map((r) => [r.id, r]));
      const now = new Date().toISOString();
      for (const item of dto.items) {
        const p = byId.get(item.id)!;
        const stageChanged = p.stage !== item.stage;
        if (!stageChanged && Number(p.position) === item.position) continue;
        if (stageChanged) await this.applyStageChange(m, p, item.stage, {});
        p.position = item.position;
        p.updatedAt = now;
        await m.save(p);
      }
    });
    return { ok: true };
  }

  async addActivity(user: User, prospectId: string, dto: CreateActivityDto): Promise<ActivityView> {
    return this.db.write(async (m) => {
      const p = await findOwned(m, Prospect, user.id, prospectId, 'Prospect');
      const now = new Date();
      // A bare date means noon local time (or now, when that is today and noon is still ahead).
      const occurredAt = dto.occurredAt ? parseUserTimestamp(dto.occurredAt, safeTimezone(user.timezone), 12 * 60, now) : now.toISOString();
      const a = m.create(Activity, { userId: user.id, prospectId: p.id, type: dto.type, content: dto.content.trim(), occurredAt });
      await m.save(a);
      // Contact activities move lastContactedAt forward (never backwards, never into the future).
      if (CONTACT_ACTIVITY_TYPES.includes(dto.type) && occurredAt <= now.toISOString()) {
        if (!p.lastContactedAt || occurredAt > p.lastContactedAt) p.lastContactedAt = occurredAt;
      }
      p.updatedAt = now.toISOString();
      await m.save(p);
      return toActivityView(a);
    });
  }

  /** For other modules (e.g. dashboard). */
  async presentByIds(userId: string, ids: string[]): Promise<ProspectView[]> {
    if (!ids.length) return [];
    return this.present(userId, await this.prospects.find({ where: { userId, id: In(ids) } }));
  }
}
