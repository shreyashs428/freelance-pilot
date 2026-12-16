import { HttpException, Injectable } from '@nestjs/common';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import type { User } from '../users/user.entity';
import { AiClient, aiDisabled, AiUnreachableError, type AiStatus } from './ai-client.service';
import { BreakdownDto, DraftEmailDto, ProposalDto, RagSearchDto } from './ai.dto';

const ragUnavailable = () =>
  new HttpException({ statusCode: 503, message: 'The knowledge index service is unreachable', error: 'RAG_UNAVAILABLE' }, 503);

/** JSON AI features + RAG proxy. Entities are checked against the caller first (404 otherwise). */
@Injectable()
export class AiService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiClient,
  ) {}

  status(refresh = false): Promise<AiStatus> {
    return this.ai.status(refresh);
  }

  private profile(user: User) {
    return { name: user.name, timezone: user.timezone, currency: user.currency, hourlyRate: Number(user.hourlyRate) };
  }

  /** LLM features need a configured provider; an unreachable service reads as "AI is off". */
  private async feature<T>(path: string, body: Record<string, unknown>): Promise<T> {
    await this.ai.requireEnabled();
    try {
      return await this.ai.request<T>('POST', path, { body });
    } catch (err) {
      if (err instanceof AiUnreachableError) throw aiDisabled();
      throw err;
    }
  }

  /** Retrieval works without an LLM; only an unreachable service (or RAG_DISABLED) is a 503. */
  private async rag<T>(method: 'GET' | 'POST', path: string, opts: { body?: unknown; headers?: Record<string, string> }): Promise<T> {
    try {
      return await this.ai.request<T>(method, path, opts);
    } catch (err) {
      if (err instanceof AiUnreachableError) throw ragUnavailable();
      throw err;
    }
  }

  async insights(user: User, token: string, prospectId: string) {
    await findOwned(this.db.manager, Prospect, user.id, prospectId, 'Prospect');
    return this.feature('/v1/insights/prospect', { userToken: token, prospectId });
  }

  briefing(user: User, token: string) {
    return this.feature('/v1/briefing', { userToken: token, user: this.profile(user) });
  }

  async breakdown(user: User, token: string, taskId: string, dto: BreakdownDto) {
    await findOwned(this.db.manager, Task, user.id, taskId, 'Task');
    return this.feature('/v1/tasks/breakdown', { userToken: token, taskId, create: dto.create ?? false });
  }

  async draftEmail(user: User, token: string, dto: DraftEmailDto) {
    await findOwned(this.db.manager, Prospect, user.id, dto.prospectId, 'Prospect');
    return this.feature('/v1/draft-email', {
      userToken: token,
      prospectId: dto.prospectId,
      purpose: dto.purpose,
      notes: dto.notes ?? null,
      user: this.profile(user),
    });
  }

  /** Round 4: RAG proposal generator (past proposals + rate card + this prospect's history). */
  async proposal(user: User, token: string, dto: ProposalDto) {
    await findOwned(this.db.manager, Prospect, user.id, dto.prospectId, 'Prospect');
    return this.feature('/v1/proposals/generate', { userToken: token, prospectId: dto.prospectId, brief: dto.brief ?? null, user: this.profile(user) });
  }

  ragStats(token: string) {
    return this.rag('GET', '/v1/rag/stats', { headers: { 'X-User-Token': token } });
  }

  async ragSearch(user: User, token: string, dto: RagSearchDto) {
    if (dto.prospectId) await findOwned(this.db.manager, Prospect, user.id, dto.prospectId, 'Prospect');
    const body: Record<string, unknown> = { userToken: token, query: dto.query };
    for (const key of ['k', 'sourceTypes', 'prospectId', 'projectId', 'rerank', 'expand'] as const) {
      if (dto[key] !== undefined) body[key] = dto[key];
    }
    return this.rag('POST', '/v1/rag/search', { body });
  }

  ragReindex(token: string) {
    return this.rag('POST', '/v1/rag/reindex', { body: { userToken: token } });
  }
}
