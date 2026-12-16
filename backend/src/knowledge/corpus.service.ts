import { Injectable } from '@nestjs/common';
import { MoreThan } from 'typeorm';
import { DbService } from '../common/database/db.service';
import type { CorpusSourceType } from '../common/enums';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { describeRecurrence } from '../tasks/recurrence';
import { Task } from '../tasks/task.entity';
import type { User } from '../users/user.entity';
import { KnowledgeDoc } from './knowledge-doc.entity';
import { RagTombstone } from './rag-tombstone.entity';
import { corpusId } from './tombstones';

export interface CorpusItem {
  id: string;
  sourceType: CorpusSourceType;
  entityId: string;
  title: string;
  text: string;
  updatedAt: string;
  metadata: Record<string, unknown>;
}

export interface CorpusResponse {
  userId: string;
  generatedAt: string;
  deletedIds: string[];
  items: CorpusItem[];
}

/**
 * Writes that started just before `generatedAt` may commit just after the corpus was read; a small
 * overlap re-sends those items next time (the AI service hashes items, so duplicates are free).
 */
export const SINCE_OVERLAP_MS = 5_000;

const LABEL: Record<string, string> = {
  note: 'Note',
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting',
  proposal: 'Proposal',
  stage_change: 'Stage change',
};
const human = (s: string) => s.replace(/_/g, ' ');
const maxIso = (...values: (string | null | undefined)[]) => values.filter((v): v is string => !!v).sort().pop() ?? '';
const money = (n: number | null | undefined, currency: string) => (n === null || n === undefined ? null : `${Number(n).toLocaleString('en-US')} ${currency}`);
const lines = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join('\n');

/**
 * Everything the RAG index should hold for one user: knowledge docs plus CRM records rendered as
 * readable text. Items carry an effective `updatedAt` that also reflects changes to the prospect or
 * project they mention (so renames propagate to `prospectName`/`projectName` metadata).
 */
@Injectable()
export class CorpusService {
  constructor(private readonly db: DbService) {}

  async build(user: User, since?: string): Promise<CorpusResponse> {
    const generatedAt = new Date().toISOString();
    const userId = user.id;
    const m = this.db.manager;
    const cutoff = since ? new Date(new Date(since).getTime() - SINCE_OVERLAP_MS).toISOString() : null;
    const [prospects, projects, docs, tasks, activities, tombstones] = await Promise.all([
      m.find(Prospect, { where: { userId } }),
      m.find(Project, { where: { userId } }),
      m.find(KnowledgeDoc, { where: { userId } }),
      m.find(Task, { where: { userId } }),
      m.find(Activity, { where: { userId } }),
      cutoff ? m.find(RagTombstone, { where: { userId, deletedAt: MoreThan(cutoff) }, order: { deletedAt: 'ASC' } }) : [],
    ]);
    const prospectById = new Map(prospects.map((p) => [p.id, p]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const pName = (id: string | null) => (id ? (prospectById.get(id)?.name ?? null) : null);
    const pUpdated = (id: string | null) => (id ? prospectById.get(id)?.updatedAt : undefined);
    const prName = (id: string | null) => (id ? (projectById.get(id)?.name ?? null) : null);
    const prUpdated = (id: string | null) => (id ? projectById.get(id)?.updatedAt : undefined);
    const cur = user.currency || 'USD';
    const items: CorpusItem[] = [];

    for (const d of docs) {
      items.push({
        id: corpusId('doc', d.id),
        sourceType: 'doc',
        entityId: d.id,
        title: d.title,
        text: d.content,
        updatedAt: maxIso(d.updatedAt, pUpdated(d.prospectId), prUpdated(d.projectId)),
        metadata: {
          kind: d.kind,
          tags: d.tags ?? [],
          prospectId: d.prospectId,
          projectId: d.projectId,
          prospectName: pName(d.prospectId),
          projectName: prName(d.projectId),
        },
      });
    }

    for (const p of prospects) {
      const title = p.company ? `${p.name} (${p.company})` : p.name;
      items.push({
        id: corpusId('prospect', p.id),
        sourceType: 'prospect',
        entityId: p.id,
        title,
        text: lines(
          `Prospect: ${title}`,
          `Stage: ${human(p.stage)} · Win probability: ${p.probability}% · Estimated deal value: ${money(p.value, cur)}`,
          `Source: ${human(p.source)}`,
          (p.email || p.phone || p.website) && `Contact: ${[p.email, p.phone, p.website].filter(Boolean).join(' · ')}`,
          p.tags?.length ? `Tags: ${p.tags.join(', ')}` : null,
          p.lastContactedAt && `Last contacted: ${p.lastContactedAt.slice(0, 10)}`,
          p.wonAt && p.stage === 'won' && `Won on: ${p.wonAt.slice(0, 10)}`,
          p.stage === 'lost' && p.lostReason && `Lost reason: ${p.lostReason}`,
          p.notes && `Notes:\n${p.notes}`,
        ),
        updatedAt: p.updatedAt,
        metadata: { stage: p.stage, tags: p.tags ?? [], source: p.source, prospectName: p.name, company: p.company },
      });
    }

    for (const a of activities) {
      const prospect = prospectById.get(a.prospectId);
      const who = prospect ? (prospect.company ? `${prospect.name} (${prospect.company})` : prospect.name) : 'Unknown prospect';
      items.push({
        id: corpusId('activity', a.id),
        sourceType: 'activity',
        entityId: a.id,
        title: `${LABEL[a.type] ?? a.type} with ${who} on ${a.occurredAt.slice(0, 10)}`,
        text: a.content,
        updatedAt: maxIso(a.createdAt, prospect?.updatedAt),
        metadata: {
          kind: a.type,
          prospectId: a.prospectId,
          prospectName: prospect?.name ?? null,
          stage: prospect?.stage,
          occurredAt: a.occurredAt,
        },
      });
    }

    for (const t of tasks) {
      const parent = t.parentId ? taskById.get(t.parentId) : undefined;
      items.push({
        id: corpusId('task', t.id),
        sourceType: 'task',
        entityId: t.id,
        title: t.title,
        text: lines(
          `Task: ${t.title}`,
          `Status: ${human(t.status)} · Priority: ${t.priority}${t.dueDate ? ` · Due: ${t.dueDate}` : ''}${t.estimateMinutes ? ` · Estimate: ${t.estimateMinutes} min` : ''}`,
          parent && `Subtask of: ${parent.title}`,
          t.projectId && pNameOr(prName(t.projectId), 'Project'),
          t.prospectId && pNameOr(pName(t.prospectId), 'Client'),
          t.tags?.length ? `Tags: ${t.tags.join(', ')}` : null,
          t.recurrence && `Repeats: ${describeRecurrence(t.recurrence)}`,
          t.completedAt && `Completed: ${t.completedAt.slice(0, 10)}`,
          t.description && `\n${t.description}`,
        ),
        // The parent's title is part of the text ("Subtask of: …"): renaming the parent changes this item too.
        updatedAt: maxIso(t.updatedAt, parent?.updatedAt, pUpdated(t.prospectId), prUpdated(t.projectId)),
        metadata: {
          tags: t.tags ?? [],
          prospectId: t.prospectId,
          projectId: t.projectId,
          prospectName: pName(t.prospectId),
          projectName: prName(t.projectId),
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
          parentId: t.parentId,
        },
      });
    }

    for (const p of projects) {
      const dates = p.startDate || p.dueDate ? `Timeline: ${p.startDate ?? '?'} → ${p.dueDate ?? '?'}` : null;
      items.push({
        id: corpusId('project', p.id),
        sourceType: 'project',
        entityId: p.id,
        title: p.name,
        text: lines(
          `Project: ${p.name}`,
          `Status: ${human(p.status)}${p.budget !== null ? ` · Budget: ${money(p.budget, cur)}` : ''}${p.hourlyRate !== null ? ` · Rate: ${money(p.hourlyRate, cur)}/h` : ''}`,
          dates,
          p.prospectId && pNameOr(pName(p.prospectId), 'Client'),
          p.description && `\n${p.description}`,
        ),
        updatedAt: maxIso(p.updatedAt, pUpdated(p.prospectId)),
        metadata: { prospectId: p.prospectId, projectId: p.id, prospectName: pName(p.prospectId), projectName: p.name, status: p.status },
      });
    }

    // After a reset (the demo account re-seeded with historical dates) everything is new to an index
    // synced before it, whatever its `updatedAt` says; the tombstones above still remove the old rows.
    const resetSinceLastSync = !!(cutoff && user.corpusResetAt && user.corpusResetAt > cutoff);
    const filtered = cutoff && !resetSinceLastSync ? items.filter((i) => i.updatedAt > cutoff) : items;
    const live = new Set(items.map((i) => i.id));
    const deletedIds = [...new Set(tombstones.map((t) => t.corpusId))].filter((id) => !live.has(id));
    return { userId, generatedAt, deletedIds, items: filtered };
  }
}

function pNameOr(name: string | null, label: string): string | null {
  return name ? `${label}: ${name}` : null;
}
