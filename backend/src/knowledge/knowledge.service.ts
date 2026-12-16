import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { extname } from 'path';
import { EntityManager, In, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { KnowledgeKind } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf, whereContains } from '../common/utils/sql';
import { excerpt, normalizeTags, wordCount } from '../common/utils/text';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import type { User } from '../users/user.entity';
import { KnowledgeDoc } from './knowledge-doc.entity';
import { CreateKnowledgeDto, KnowledgeQueryDto, MAX_DOC_CHARS, UpdateKnowledgeDto, UploadKnowledgeDto } from './knowledge.dto';
import { addTombstones } from './tombstones';

export interface KnowledgeDocView {
  id: string;
  title: string;
  kind: KnowledgeKind;
  content: string;
  tags: string[];
  prospectId: string | null;
  prospectName: string | null;
  projectId: string | null;
  projectName: string | null;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeDocSummary = Omit<KnowledgeDocView, 'content'> & { excerpt: string };

export interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
  size: number;
}

export const UPLOAD_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.json'];
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

/** Decodes an upload as strict UTF-8 text (BOM stripped); rejects binary content. */
export function decodeTextUpload(buffer: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new BadRequestException('The file must be UTF-8 encoded text');
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes('\u0000')) throw new BadRequestException('The file looks binary; upload a text file');
  return text;
}

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly db: DbService,
    @InjectRepository(KnowledgeDoc) private readonly docs: Repository<KnowledgeDoc>,
  ) {}

  private async names(userId: string, rows: { prospectId: string | null; projectId: string | null }[], m: EntityManager = this.db.manager) {
    const prospectIds = idsOf(rows, (r) => r.prospectId);
    const projectIds = idsOf(rows, (r) => r.projectId);
    const [prospects, projects] = await Promise.all([
      prospectIds.length ? m.find(Prospect, { select: { id: true, name: true }, where: { userId, id: In(prospectIds) } }) : [],
      projectIds.length ? m.find(Project, { select: { id: true, name: true }, where: { userId, id: In(projectIds) } }) : [],
    ]);
    return { prospect: new Map(prospects.map((p) => [p.id, p.name])), project: new Map(projects.map((p) => [p.id, p.name])) };
  }

  private async present(userId: string, doc: KnowledgeDoc, m?: EntityManager): Promise<KnowledgeDocView> {
    const n = await this.names(userId, [doc], m);
    return {
      id: doc.id,
      title: doc.title,
      kind: doc.kind,
      content: doc.content,
      tags: doc.tags ?? [],
      prospectId: doc.prospectId,
      prospectName: doc.prospectId ? (n.prospect.get(doc.prospectId) ?? null) : null,
      projectId: doc.projectId,
      projectName: doc.projectId ? (n.project.get(doc.projectId) ?? null) : null,
      wordCount: Number(doc.wordCount),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async list(user: User, q: KnowledgeQueryDto): Promise<KnowledgeDocSummary[]> {
    const qb = this.docs
      .createQueryBuilder('d')
      .select(['d.id', 'd.title', 'd.kind', 'd.tags', 'd.prospectId', 'd.projectId', 'd.wordCount', 'd.createdAt', 'd.updatedAt'])
      .addSelect('SUBSTR(d.content, 1, 2000)', 'head')
      .where('d.userId = :userId', { userId: user.id });
    if (q.kind) qb.andWhere('d.kind = :kind', { kind: q.kind });
    if (q.prospectId) qb.andWhere('d.prospectId = :prospectId', { prospectId: q.prospectId });
    if (q.projectId) qb.andWhere('d.projectId = :projectId', { projectId: q.projectId });
    whereContains(qb, ['d.title', 'd.content', 'd.tags'], q.q);
    qb.orderBy('d.updatedAt', 'DESC');
    const { entities, raw } = await qb.getRawAndEntities<{ head: string }>();
    const n = await this.names(user.id, entities);
    return entities.map((d, i) => ({
      id: d.id,
      title: d.title,
      kind: d.kind,
      tags: d.tags ?? [],
      prospectId: d.prospectId,
      prospectName: d.prospectId ? (n.prospect.get(d.prospectId) ?? null) : null,
      projectId: d.projectId,
      projectName: d.projectId ? (n.project.get(d.projectId) ?? null) : null,
      wordCount: Number(d.wordCount),
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      excerpt: excerpt(raw[i]?.head ?? ''),
    }));
  }

  async get(user: User, id: string): Promise<KnowledgeDocView> {
    return this.present(user.id, await findOwned(this.db.manager, KnowledgeDoc, user.id, id, 'Document'));
  }

  private async checkLinks(m: EntityManager, userId: string, dto: { prospectId?: string | null; projectId?: string | null }) {
    if (dto.prospectId) await findOwned(m, Prospect, userId, dto.prospectId, 'Prospect');
    if (dto.projectId) await findOwned(m, Project, userId, dto.projectId, 'Project');
  }

  async create(user: User, dto: CreateKnowledgeDto): Promise<KnowledgeDocView> {
    if (!dto.content.trim()) throw new BadRequestException('content should not be empty');
    return this.db.write(async (m) => {
      await this.checkLinks(m, user.id, dto);
      const doc = m.create(KnowledgeDoc, {
        userId: user.id,
        title: dto.title.trim(),
        kind: dto.kind ?? 'note',
        content: dto.content,
        tags: normalizeTags(dto.tags),
        prospectId: dto.prospectId ?? null,
        projectId: dto.projectId ?? null,
        wordCount: wordCount(dto.content),
      });
      await m.save(doc);
      return this.present(user.id, doc, m);
    });
  }

  async update(user: User, id: string, dto: UpdateKnowledgeDto): Promise<KnowledgeDocView> {
    if (dto.content !== undefined && !dto.content.trim()) throw new BadRequestException('content should not be empty');
    return this.db.write(async (m) => {
      const doc = await findOwned(m, KnowledgeDoc, user.id, id, 'Document');
      await this.checkLinks(m, user.id, dto);
      if (dto.title !== undefined) doc.title = dto.title.trim();
      if (dto.kind !== undefined) doc.kind = dto.kind;
      if (dto.content !== undefined) {
        doc.content = dto.content;
        doc.wordCount = wordCount(dto.content);
      }
      if (dto.tags !== undefined) doc.tags = normalizeTags(dto.tags);
      if (dto.prospectId !== undefined) doc.prospectId = dto.prospectId;
      if (dto.projectId !== undefined) doc.projectId = dto.projectId;
      doc.updatedAt = new Date().toISOString();
      await m.save(doc);
      return this.present(user.id, doc, m);
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const doc = await findOwned(m, KnowledgeDoc, user.id, id, 'Document');
      await m.delete(KnowledgeDoc, { id: doc.id, userId: user.id });
      await addTombstones(m, user.id, 'doc', [doc.id]);
    });
    return { ok: true };
  }

  async upload(user: User, file: UploadedFileLike | undefined, dto: UploadKnowledgeDto): Promise<KnowledgeDocView> {
    if (!file || !file.buffer) throw new BadRequestException('A file is required (multipart field "file")');
    const ext = extname(file.originalname || '').toLowerCase();
    if (!UPLOAD_EXTENSIONS.includes(ext)) {
      throw new BadRequestException(`Unsupported file type "${ext || 'none'}". Allowed: ${UPLOAD_EXTENSIONS.join(', ')}`);
    }
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestException('File too large (max 2 MB)');
    const content = decodeTextUpload(file.buffer);
    if (!content.trim()) throw new BadRequestException('The file is empty');
    if (content.length > MAX_DOC_CHARS) throw new BadRequestException(`The file has more than ${MAX_DOC_CHARS} characters`);
    const base = (file.originalname || 'Untitled').replace(/\\/g, '/').split('/').pop() ?? 'Untitled';
    const title = (dto.title?.trim() || base.slice(0, base.length - ext.length).trim() || 'Untitled').slice(0, 200);
    return this.create(user, {
      title,
      kind: dto.kind ?? (ext === '.csv' || ext === '.json' ? 'other' : 'note'),
      content,
      prospectId: dto.prospectId ?? null,
      projectId: dto.projectId ?? null,
    });
  }
}
