import { BadRequestException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { EntityManager, IsNull } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { CsvSyntaxError, parseCsv, toCsv, type CsvCell } from '../common/utils/csv';
import { normalizeTags } from '../common/utils/text';
import { localClock, localDate, parseUserTimestamp, safeTimezone } from '../common/utils/time';
import { Project } from '../projects/project.entity';
import { normalizeEmail, normalizeName } from '../prospects/merge';
import { Prospect } from '../prospects/prospect.entity';
import { CreateProspectDto } from '../prospects/prospects.dto';
import { ProspectsService } from '../prospects/prospects.service';
import { describeRecurrence } from '../tasks/recurrence';
import { Task } from '../tasks/task.entity';
import { CreateTaskDto } from '../tasks/tasks.dto';
import { TasksService } from '../tasks/tasks.service';
import type { User } from '../users/user.entity';
import { MAX_IMPORT_ROWS, type DuplicateMode, type ImportCommitDto, type ImportPreviewDto } from './import-export.dto';
import { buildRow, FIELDS, suggestMapping, type ImportEntity } from './import-spec';

/** Calendar date of a stored UTC timestamp in the user's timezone (exports show local days). */
function localDay(user: User): (iso: string | null | undefined) => string | null {
  const tz = safeTimezone(user.timezone);
  return (iso) => (iso ? localDate(iso, tz) : null);
}

/** A task row's create fields (the file's "Completed at" is not one: it is applied after the insert). */
function taskFields(data: Record<string, unknown>): Record<string, unknown> {
  const { completedAt: _completedAt, ...rest } = data;
  return rest;
}

/** The file's completion day as a timestamp: noon in the user's timezone (now, if that is still ahead today). */
function completedAtOf(user: User, data: Record<string, unknown>): string | undefined {
  const day = data.completedAt;
  return typeof day === 'string' && data.status === 'done' ? parseUserTimestamp(day, safeTimezone(user.timezone), 12 * 60, new Date()) : undefined;
}

export type ImportRowStatus = 'new' | 'duplicate' | 'invalid';

export interface ImportRowPreview {
  /** 1-based data row (the header is row 0). */
  row: number;
  status: ImportRowStatus;
  data: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  duplicateOf: { id: string | null; label: string; row: number | null } | null;
}

export interface ImportPreview {
  entity: ImportEntity;
  headers: string[];
  mapping: Record<string, string>;
  suggestedMapping: Record<string, string>;
  fields: { key: string; label: string; required: boolean }[];
  totalRows: number;
  counts: Record<ImportRowStatus, number>;
  /** First 200 rows (all counted above). */
  rows: ImportRowPreview[];
}

export interface ImportResult {
  entity: ImportEntity;
  created: number;
  updated: number;
  skipped: number;
  invalid: number;
  errors: { row: number; message: string }[];
}

interface Analysed {
  rows: (ImportRowPreview & { refs: Record<string, string> })[];
  preview: ImportPreview;
}

const flat = (errors: ValidationError[]): string[] => errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...flat(e.children ?? [])]);

@Injectable()
export class ImportExportService {
  constructor(
    private readonly db: DbService,
    private readonly prospects: ProspectsService,
    private readonly tasks: TasksService,
  ) {}

  // ------------------------------------------------------------------ export

  async exportCsv(user: User, entity: ImportEntity): Promise<string> {
    return entity === 'prospects' ? this.exportProspects(user) : this.exportTasks(user);
  }

  private async exportProspects(user: User): Promise<string> {
    const rows = await this.prospects.list(user, {});
    const day = localDay(user);
    const header = ['Name', 'Company', 'Email', 'Phone', 'Website', 'Source', 'Stage', 'Value', 'Probability', 'Expected close date', 'Tags', 'Lead score', 'Last contacted', 'Lost reason', 'Notes', 'Created'];
    const body: CsvCell[][] = rows.map((p) => [
      p.name,
      p.company,
      p.email,
      p.phone,
      p.website,
      p.source,
      p.stage,
      p.value,
      p.probability,
      p.expectedCloseDate,
      p.tags.join('; '),
      p.score,
      day(p.lastContactedAt),
      p.lostReason,
      p.notes,
      day(p.createdAt),
    ]);
    return toCsv([header, ...body]);
  }

  private async exportTasks(user: User): Promise<string> {
    const rows = await this.tasks.list(user, { includeDone: true });
    const day = localDay(user);
    const header = ['Title', 'Status', 'Priority', 'Due date', 'Estimate (min)', 'Project', 'Prospect', 'Tags', 'Repeats', 'Tracked (min)', 'Completed at', 'Created', 'Description'];
    const body: CsvCell[][] = rows.map((t) => [
      t.title,
      t.status,
      t.priority,
      t.dueDate,
      t.estimateMinutes,
      t.projectName,
      t.prospectName,
      t.tags.join('; '),
      t.recurrence ? describeRecurrence(t.recurrence) : null,
      t.trackedMinutes,
      day(t.completedAt),
      day(t.createdAt),
      t.description,
    ]);
    return toCsv([header, ...body]);
  }

  // ------------------------------------------------------------------ import

  private parse(csv: string): { headers: string[]; data: string[][] } {
    let rows: string[][];
    try {
      rows = parseCsv(csv);
    } catch (err) {
      if (err instanceof CsvSyntaxError) throw new BadRequestException(err.message);
      throw err;
    }
    if (rows.length < 2) throw new BadRequestException('The file needs a header row and at least one data row');
    const headers = rows[0].map((h, i) => h.trim() || `Column ${i + 1}`);
    if (new Set(headers).size !== headers.length) throw new BadRequestException('Column headers must be unique');
    const data = rows.slice(1);
    if (data.length > MAX_IMPORT_ROWS) throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} rows can be imported at once (this file has ${data.length})`);
    return { headers, data };
  }

  private checkMapping(entity: ImportEntity, headers: string[], mapping: Record<string, string>): void {
    const keys = new Set(FIELDS[entity].map((f) => f.key));
    for (const [k, h] of Object.entries(mapping)) {
      if (!keys.has(k)) throw new BadRequestException(`Unknown field "${k}" in mapping`);
      if (typeof h !== 'string' || !headers.includes(h)) throw new BadRequestException(`Column "${String(h)}" mapped to ${k} is not in the file`);
    }
    for (const f of FIELDS[entity]) if (f.required && !mapping[f.key]) throw new BadRequestException(`Map a column to ${f.label} (required)`);
  }

  private async analyse(m: EntityManager, user: User, entity: ImportEntity, dto: ImportPreviewDto): Promise<Analysed> {
    const { headers, data } = this.parse(dto.csv);
    const tz = safeTimezone(user.timezone);
    const { today } = localClock(tz);
    const suggested = suggestMapping(entity, headers);
    const mapping = Object.fromEntries(Object.entries(dto.mapping ?? suggested).filter(([, h]) => !!h));
    this.checkMapping(entity, headers, mapping);

    // Existing records, keyed for duplicate detection.
    const existing = new Map<string, { id: string; label: string }>();
    const refIndex = { project: new Map<string, string>(), prospect: new Map<string, string>() };
    if (entity === 'prospects') {
      for (const p of await m.find(Prospect, { where: { userId: user.id } })) {
        const label = p.company ? `${p.name} (${p.company})` : p.name;
        if (p.email) existing.set(`e:${normalizeEmail(p.email)}`, { id: p.id, label });
        existing.set(`n:${normalizeName(p.name)}|${normalizeName(p.company)}`, { id: p.id, label });
      }
    } else {
      for (const t of await m.find(Task, { where: { userId: user.id, parentId: IsNull() } })) existing.set(`t:${normalizeName(t.title)}|${t.dueDate ?? ''}`, { id: t.id, label: t.title });
      for (const p of await m.find(Project, { select: { id: true, name: true }, where: { userId: user.id } })) refIndex.project.set(normalizeName(p.name), p.id);
      for (const p of await m.find(Prospect, { select: { id: true, name: true, company: true }, where: { userId: user.id } })) {
        refIndex.prospect.set(normalizeName(p.name), p.id);
        if (p.company) refIndex.prospect.set(normalizeName(p.company), p.id);
      }
    }
    const keysOf = (d: Record<string, unknown>): string[] =>
      entity === 'prospects'
        ? [d.email ? `e:${normalizeEmail(String(d.email))}` : '', `n:${normalizeName(String(d.name ?? ''))}|${normalizeName((d.company as string) ?? '')}`].filter(Boolean)
        : [`t:${normalizeName(String(d.title ?? ''))}|${(d.dueDate as string) ?? ''}`];

    const seenInFile = new Map<string, number>();
    // Existing records already matched by an earlier row (id → row): one record is never updated twice.
    const claimed = new Map<string, number>();
    const rows: Analysed['rows'] = [];
    for (let i = 0; i < data.length; i++) {
      const built = buildRow(entity, headers, data[i], mapping, tz);
      const row = i + 1;
      // Resolve references (tasks → project / prospect by name).
      for (const [field, name] of Object.entries(built.refs)) {
        const id = refIndex[field as 'project' | 'prospect'].get(normalizeName(name));
        if (id) built.data[`${field}Id`] = id;
        else built.warnings.push(`No ${field} named “${name}”; left unlinked`);
      }
      if (typeof built.data.completedAt === 'string' && built.data.completedAt > today) {
        built.warnings.push(`Completed at ${built.data.completedAt} is in the future; the import time is used`);
        delete built.data.completedAt;
      }
      if (!built.errors.length) {
        const dto: object = entity === 'prospects' ? plainToInstance(CreateProspectDto, built.data) : plainToInstance(CreateTaskDto, taskFields(built.data));
        built.errors.push(...flat(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })));
      }
      let status: ImportRowStatus = built.errors.length ? 'invalid' : 'new';
      let duplicateOf: ImportRowPreview['duplicateOf'] = null;
      if (status === 'new') {
        // A repeat of an earlier row wins over a match in the database, so one record is never
        // updated twice by the same file.
        // A row can match the record an earlier row matched through another key (the earlier row
        // by email, this one by name and company): it then repeats that earlier row.
        const keys = keysOf(built.data);
        const hit = keys.map((k) => existing.get(k)).find(Boolean);
        const earlier = keys.map((k) => seenInFile.get(k)).find((r) => r !== undefined) ?? (hit ? claimed.get(hit.id) : undefined);
        if (earlier !== undefined) duplicateOf = { id: null, label: `Row ${earlier} of this file`, row: earlier };
        else if (hit) {
          duplicateOf = { id: hit.id, label: hit.label, row: null };
          claimed.set(hit.id, row);
        }
        if (duplicateOf) status = 'duplicate';
        for (const key of keysOf(built.data)) if (!seenInFile.has(key)) seenInFile.set(key, row);
      }
      rows.push({ row, status, data: built.data, errors: built.errors, warnings: built.warnings, duplicateOf, refs: built.refs });
    }
    const counts = { new: 0, duplicate: 0, invalid: 0 };
    for (const r of rows) counts[r.status]++;
    return {
      rows,
      preview: {
        entity,
        headers,
        mapping,
        suggestedMapping: suggested,
        fields: FIELDS[entity].map((f) => ({ key: f.key, label: f.label, required: !!f.required })),
        totalRows: rows.length,
        counts,
        rows: rows.slice(0, 200).map(({ refs: _refs, ...r }) => r),
      },
    };
  }

  preview(user: User, entity: ImportEntity, dto: ImportPreviewDto): Promise<ImportPreview> {
    return this.analyse(this.db.manager, user, entity, dto).then((a) => a.preview);
  }

  /**
   * Imports every valid row in ONE transaction. Duplicates (of existing records, or of an earlier
   * row in the same file) are skipped, update the existing record (`update`; in-file repeats are
   * skipped) or are created anyway (`create`). Invalid rows are reported and skipped.
   */
  async commit(user: User, entity: ImportEntity, dto: ImportCommitDto): Promise<ImportResult> {
    const mode: DuplicateMode = dto.duplicates ?? 'skip';
    return this.db.write(async (m) => {
      const { rows } = await this.analyse(m, user, entity, dto);
      const result: ImportResult = { entity, created: 0, updated: 0, skipped: 0, invalid: 0, errors: [] };
      for (const r of rows) {
        if (r.status === 'invalid') {
          result.invalid++;
          result.errors.push({ row: r.row, message: r.errors.join('; ') });
          continue;
        }
        if (r.status === 'duplicate' && (mode === 'skip' || (mode === 'update' && !r.duplicateOf?.id))) {
          result.skipped++;
          continue;
        }
        if (r.status === 'duplicate' && mode === 'update' && r.duplicateOf?.id) {
          await this.updateExisting(m, user, entity, r.duplicateOf.id, r.data);
          result.updated++;
          continue;
        }
        if (entity === 'prospects') await this.prospects.createIn(m, user, plainToInstance(CreateProspectDto, r.data));
        else await this.tasks.createIn(m, user, plainToInstance(CreateTaskDto, taskFields(r.data)), { completedAt: completedAtOf(user, r.data) });
        result.created++;
      }
      return result;
    });
  }

  /** `update` mode: only the columns the file provides change; tags are added, not replaced. */
  private async updateExisting(m: EntityManager, user: User, entity: ImportEntity, id: string, data: Record<string, unknown>): Promise<void> {
    if (entity === 'prospects') {
      const p = await m.findOneOrFail(Prospect, { where: { id, userId: user.id } });
      const patch = plainToInstance(CreateProspectDto, { ...data, tags: data.tags ? normalizeTags([...(p.tags ?? []), ...(data.tags as string[])]) : undefined });
      await this.prospects.updateIn(m, user, p, patch);
    } else {
      const t = await m.findOneOrFail(Task, { where: { id, userId: user.id } });
      const { tags, ...rest } = taskFields(data);
      await this.tasks.applyPatch(m, user, t, { ...plainToInstance(CreateTaskDto, rest), ...(tags ? { addTags: tags as string[] } : {}) });
      const completedAt = completedAtOf(user, data);
      if (completedAt && t.status === 'done' && t.completedAt !== completedAt) {
        t.completedAt = completedAt;
        await m.save(t);
      }
    }
  }
}
