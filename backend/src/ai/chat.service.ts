import { BadRequestException, ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { OkResponse } from '../common/types';
import { SseParser, sseFrame } from '../common/utils/sse-parser';
import { titleFrom } from '../common/utils/text';
import type { User } from '../users/user.entity';
import { AiClient, AiUnreachableError, mapAiError } from './ai-client.service';
import { ChatMessage } from './chat-message.entity';
import { Conversation, type PendingAction } from './conversation.entity';
import { ChatDto } from './ai.dto';

export interface ConversationView {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageView {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  events: Record<string, unknown>[];
  createdAt: string;
}

/** Number of prior messages replayed to the agent (plain text only). */
export const HISTORY_LIMIT = 30;

/** Events kept with an assistant message (text is accumulated into `content`; `done` is implicit). */
const PERSISTED_EVENTS = new Set(['start', 'status', 'tool_call', 'tool_result', 'sources', 'confirm', 'error']);

/** Accumulates what the agent streamed, parsing the SSE bytes on the side. */
export class StreamCollector {
  private readonly parser = new SseParser();
  private readonly decoder = new TextDecoder();
  text = '';
  events: Record<string, unknown>[] = [];
  confirm: PendingAction | null = null;
  sawDone = false;
  bytes = 0;

  feedBytes(chunk: Uint8Array): void {
    this.bytes += chunk.byteLength;
    this.feedEvents(this.parser.feed(this.decoder.decode(chunk, { stream: true })));
  }

  end(): void {
    this.feedEvents(this.parser.feed(this.decoder.decode()));
    this.feedEvents(this.parser.flush());
  }

  record(event: Record<string, unknown>): void {
    this.feedEvents([event]);
  }

  private feedEvents(events: Record<string, unknown>[]): void {
    for (const ev of events) {
      const type = ev.type;
      if (type === 'text') {
        if (typeof ev.delta === 'string') this.text += ev.delta;
      } else if (type === 'done') {
        this.sawDone = true;
      } else if (typeof type === 'string' && PERSISTED_EVENTS.has(type)) {
        this.events.push(ev);
        if (type === 'confirm' && typeof ev.id === 'string' && typeof ev.name === 'string') {
          this.confirm = {
            id: ev.id,
            name: ev.name,
            input: ev.input && typeof ev.input === 'object' ? (ev.input as Record<string, unknown>) : {},
            summary: typeof ev.summary === 'string' ? ev.summary : ev.name,
          };
        }
      }
    }
  }
}

function waitForDrain(res: Response): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger('ChatService');

  constructor(
    private readonly db: DbService,
    private readonly ai: AiClient,
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(ChatMessage) private readonly messages: Repository<ChatMessage>,
  ) {}

  static toConversationView(c: Conversation): ConversationView {
    return { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt };
  }

  static toMessageView(m: ChatMessage): ChatMessageView {
    return { id: m.id, conversationId: m.conversationId, role: m.role, content: m.content, events: m.events ?? [], createdAt: m.createdAt };
  }

  // ------------------------------------------------------------------ history

  async list(user: User): Promise<ConversationView[]> {
    const rows = await this.conversations.find({ where: { userId: user.id }, order: { updatedAt: 'DESC', createdAt: 'DESC' } });
    return rows.map(ChatService.toConversationView);
  }

  async get(user: User, id: string): Promise<ConversationView & { messages: ChatMessageView[] }> {
    const c = await findOwned(this.db.manager, Conversation, user.id, id, 'Conversation');
    const msgs = await this.messages.find({ where: { userId: user.id, conversationId: c.id }, order: { seq: 'ASC', createdAt: 'ASC' } });
    return { ...ChatService.toConversationView(c), messages: msgs.map(ChatService.toMessageView) };
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const c = await findOwned(m, Conversation, user.id, id, 'Conversation');
      await m.delete(ChatMessage, { userId: user.id, conversationId: c.id });
      await m.delete(Conversation, { userId: user.id, id: c.id });
    });
    return { ok: true };
  }

  // ------------------------------------------------------------------ streaming chat

  /**
   * Streams one agent turn as SSE. Errors before any byte is written (validation, 404, 409, AI
   * disabled) are thrown and rendered as JSON by the exception filter; later failures become
   * `error` + `done` events.
   */
  async stream(user: User, token: string, dto: ChatDto, res: Response): Promise<void> {
    if (!!dto.message === !!dto.action) throw new BadRequestException('Provide either message or action (exactly one)');
    if (dto.action && !dto.conversationId) throw new BadRequestException('conversationId is required to answer a confirmation');
    await this.ai.requireEnabled();

    const prep = await this.db.write(async (m) => {
      let conv: Conversation;
      if (dto.conversationId) {
        conv = await findOwned(m, Conversation, user.id, dto.conversationId, 'Conversation');
      } else {
        conv = m.create(Conversation, { userId: user.id, title: titleFrom(dto.message ?? ''), pendingAction: null });
        await m.save(conv);
      }
      let pending: PendingAction | null = null;
      let content = dto.message?.trim() ?? '';
      if (dto.action) {
        pending = conv.pendingAction;
        if (!pending || pending.id !== dto.action.id) throw new ConflictException('There is no pending action with this id (it may have been answered already)');
        content = `${dto.action.approved ? 'Approved' : 'Cancelled'}: ${pending.summary || pending.name}`;
      }
      const prior = await m.find(ChatMessage, {
        where: { userId: user.id, conversationId: conv.id },
        order: { seq: 'DESC', createdAt: 'DESC' },
        take: HISTORY_LIMIT,
      });
      prior.reverse();
      const seq = (prior.at(-1)?.seq ?? 0) + 1;
      const now = new Date().toISOString();
      await m.save(m.create(ChatMessage, { userId: user.id, conversationId: conv.id, role: 'user', content, events: [], seq, createdAt: now }));
      // A new message supersedes an unanswered confirmation; a decision consumes it.
      conv.pendingAction = null;
      conv.updatedAt = now;
      await m.save(conv);
      return { conv, prior, pending, seq };
    });

    const history = prep.prior.filter((p) => p.content.trim()).map((p) => ({ role: p.role, content: p.content }));
    const body: Record<string, unknown> = {
      userToken: token,
      messages: dto.message ? [...history, { role: 'user', content: dto.message.trim() }] : history,
      user: { name: user.name, timezone: user.timezone, currency: user.currency, hourlyRate: Number(user.hourlyRate) },
      context: dto.context ?? null,
    };
    if (dto.action && prep.pending) {
      body.pendingAction = { id: prep.pending.id, name: prep.pending.name, input: prep.pending.input };
      body.actionDecision = { id: dto.action.id, approved: dto.action.approved };
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.socket?.setNoDelay?.(true);
    res.write(sseFrame({ type: 'conversation', conversationId: prep.conv.id }));

    const collector = new StreamCollector();
    const upstreamAbort = new AbortController();
    let clientGone = false;
    const onClose = () => {
      if (!res.writableFinished) {
        clientGone = true;
        upstreamAbort.abort();
      }
    };
    res.on('close', onClose);
    const emit = (event: Record<string, unknown>) => {
      collector.record(event);
      if (!clientGone && !res.writableEnded) res.write(sseFrame(event));
    };

    try {
      const upstream = await this.ai.openStream('/v1/agent/chat', body, upstreamAbort.signal);
      if (!upstream.ok || !upstream.body) {
        const err = mapAiError(upstream.status, await upstream.text().catch(() => ''));
        emit({ type: 'error', message: ChatService.errorText(err) });
        emit({ type: 'done' });
      } else {
        for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
          if (clientGone) break;
          // Pass the bytes through unchanged (pings included), parse a copy on the side.
          if (!res.write(Buffer.from(chunk))) await waitForDrain(res);
          collector.feedBytes(chunk);
        }
        collector.end();
        if (!clientGone && !collector.sawDone) {
          emit({ type: 'error', message: 'The AI stream ended unexpectedly. Please try again.' });
          emit({ type: 'done' });
        }
      }
    } catch (err) {
      if (!clientGone) {
        if (!(err instanceof AiUnreachableError) && !(err instanceof HttpException)) this.logger.warn(`Agent stream failed: ${String(err)}`);
        emit({ type: 'error', message: ChatService.errorText(err) });
        emit({ type: 'done' });
      }
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
      await this.persist(user, prep.conv.id, prep.seq + 1, collector, collector.bytes === 0 ? prep.pending : null).catch((e) =>
        this.logger.error(`Failed to save the assistant message: ${String(e)}`),
      );
    }
  }

  private static errorText(err: unknown): string {
    if (err instanceof AiUnreachableError) return 'The AI service is unreachable right now. Please try again in a moment.';
    if (err instanceof HttpException) {
      const r = err.getResponse() as { message?: unknown };
      const msg = Array.isArray(r?.message) ? r.message.join('; ') : r?.message;
      return typeof msg === 'string' && msg ? msg : err.message;
    }
    return 'Something went wrong while talking to the AI service.';
  }

  /** Saves the assistant turn and the latest pending confirmation; restores an unconsumed decision. */
  private async persist(user: User, conversationId: string, seq: number, c: StreamCollector, restorePending: PendingAction | null): Promise<void> {
    await this.db.write(async (m) => {
      const conv = await m.findOne(Conversation, { where: { id: conversationId, userId: user.id } });
      if (!conv) return; // deleted meanwhile
      const now = new Date().toISOString();
      if (c.text || c.events.length) {
        await m.save(m.create(ChatMessage, { userId: user.id, conversationId, role: 'assistant', content: c.text, events: c.events, seq, createdAt: now }));
      }
      if (c.confirm) conv.pendingAction = c.confirm;
      else if (restorePending) conv.pendingAction = restorePending;
      conv.updatedAt = now;
      await m.save(conv);
    });
  }
}
