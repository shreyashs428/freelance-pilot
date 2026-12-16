import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { In, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { OkResponse } from '../common/types';
import { SseParser, sseFrame } from '../common/utils/sse-parser';
import { titleFrom } from '../common/utils/text';
import { lastNDays, localClock, localDate, startOfLocalDay } from '../common/utils/time';
import type { User } from '../users/user.entity';
import { AiClient, AiUnreachableError, mapAiError } from './ai-client.service';
import { ChatMessage } from './chat-message.entity';
import { Conversation, type PendingAction } from './conversation.entity';
import { ChatDto, FeedbackDto, RenameConversationDto, UsageQueryDto } from './ai.dto';
import { aggregateUsage, sanitizeRun, type RunStats, type UsageReport } from './run-stats';

export interface ConversationView {
  id: string;
  title: string;
  titleSource: 'auto' | 'ai' | 'user';
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageView {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  events: Record<string, unknown>[];
  run: RunStats | null;
  feedback: 'up' | 'down' | null;
  createdAt: string;
}

/** Number of prior messages replayed to the agent (plain text only). */
export const HISTORY_LIMIT = 30;

/** How long a new turn waits for the conversation's running turn to finish (a Stop just before a resend) before `409`. */
export const BUSY_WAIT_MS = 3_000;

/** Events kept with an assistant message (text is accumulated into `content`; `done` is implicit). */
const PERSISTED_EVENTS = new Set(['start', 'status', 'tool_call', 'tool_result', 'sources', 'confirm', 'plan', 'error']);

/** Cleans a generated conversation title (one line, no quotes or trailing punctuation, max 80 chars). */
export function cleanTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/^["'“”‘’`*#\s]+|["'“”‘’`*\s]+$/g, '')
    .replace(/[.!?:;,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length >= 2 ? t.slice(0, 80) : null;
}

/** Accumulates what the agent streamed, parsing the SSE bytes on the side. */
export class StreamCollector {
  private readonly parser = new SseParser();
  private readonly decoder = new TextDecoder();
  text = '';
  events: Record<string, unknown>[] = [];
  confirm: PendingAction | null = null;
  run: RunStats | null = null;
  title: string | null = null;
  sawDone = false;
  bytes = 0;

  feedBytes(chunk: Uint8Array): void {
    this.bytes += chunk.byteLength;
    this.feedEvents(this.parser.feed(this.decoder.decode(chunk, { stream: true })));
  }

  /** True when the bytes passed through so far end inside an SSE frame (the upstream died mid-write). */
  get midFrame(): boolean {
    return this.parser.midEvent;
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
      } else if (type === 'run') {
        this.run = sanitizeRun(ev);
      } else if (type === 'title') {
        this.title = cleanTitle(ev.title) ?? this.title;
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
  /**
   * Conversations with a turn in flight, and a promise settled when it ends (one API process next to its SQLite
   * file). Two turns at once in one conversation (two tabs) interleaved their messages and could leave a
   * confirmation pending that the other turn had already superseded.
   */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly db: DbService,
    private readonly ai: AiClient,
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(ChatMessage) private readonly messages: Repository<ChatMessage>,
  ) {}

  static toConversationView(c: Conversation): ConversationView {
    return { id: c.id, title: c.title, titleSource: c.titleSource ?? 'auto', createdAt: c.createdAt, updatedAt: c.updatedAt };
  }

  static toMessageView(m: ChatMessage): ChatMessageView {
    return {
      id: m.id,
      conversationId: m.conversationId,
      role: m.role,
      content: m.content,
      events: m.events ?? [],
      run: m.run ? sanitizeRun(m.run as unknown as Record<string, unknown>) : null,
      feedback: m.feedback ?? null,
      createdAt: m.createdAt,
    };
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

  /** Renames a conversation; a user-chosen title is never replaced by a generated one. */
  async rename(user: User, id: string, dto: RenameConversationDto): Promise<ConversationView> {
    return this.db.write(async (m) => {
      const c = await findOwned(m, Conversation, user.id, id, 'Conversation');
      c.title = dto.title.replace(/\s+/g, ' ').trim().slice(0, 200);
      c.titleSource = 'user';
      await m.save(c);
      return ChatService.toConversationView(c);
    });
  }

  /** Thumbs up/down (or clear) on an assistant answer. */
  async feedback(user: User, messageId: string, dto: FeedbackDto): Promise<ChatMessageView> {
    return this.db.write(async (m) => {
      const msg = await m.findOne(ChatMessage, { where: { id: messageId, userId: user.id } });
      if (!msg || msg.role !== 'assistant') throw new NotFoundException('Message not found');
      msg.feedback = dto.feedback ?? null;
      await m.save(msg);
      return ChatService.toMessageView(msg);
    });
  }

  /** Copilot usage over the last `days` days in the user's timezone (runs, tokens, latency, tools, feedback). */
  async usage(user: User, q: UsageQueryDto, now: Date = new Date()): Promise<UsageReport> {
    const days = q.days ?? 30;
    const clock = localClock(user.timezone, now);
    const dayKeys = lastNDays(clock.today, days);
    const from = startOfLocalDay(dayKeys[0], clock.tz).toISOString();
    const rows = await this.messages
      .createQueryBuilder('m')
      .select(['m.conversationId', 'm.createdAt', 'm.run', 'm.feedback'])
      .where('m.userId = :userId AND m.role = :role AND m.run IS NOT NULL AND m.createdAt >= :from', { userId: user.id, role: 'assistant', from })
      .getMany();
    return aggregateUsage(
      rows.map((r) => ({ conversationId: r.conversationId, createdAt: r.createdAt, day: localDate(r.createdAt, clock.tz), run: sanitizeRun((r.run ?? {}) as unknown as Record<string, unknown>), feedback: r.feedback ?? null })),
      dayKeys,
      from,
    );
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
    let release!: () => void;
    const finished = new Promise<void>((resolve) => (release = resolve));
    const held: string[] = [];
    const hold = (id: string) => {
      this.running.set(id, finished);
      held.push(id);
    };
    try {
      if (dto.conversationId) await this.claim(dto.conversationId, hold);
      await this.streamTurn(user, token, dto, res, hold);
    } finally {
      for (const id of held) if (this.running.get(id) === finished) this.running.delete(id);
      release();
    }
  }

  /** Waits (briefly) until no turn runs in the conversation, then marks it busy in the same tick. */
  private async claim(id: string, hold: (id: string) => void): Promise<void> {
    const deadline = Date.now() + BUSY_WAIT_MS;
    for (;;) {
      const busy = this.running.get(id);
      if (!busy) return hold(id);
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new HttpException(
          {
            statusCode: HttpStatus.CONFLICT,
            message: 'A reply is still being written in this conversation (perhaps in another tab). Wait for it to finish, then send again.',
            error: 'CONVERSATION_BUSY',
          },
          HttpStatus.CONFLICT,
        );
      }
      await Promise.race([busy, new Promise((resolve) => setTimeout(resolve, left).unref?.())]);
    }
  }

  /** The stored user message a retry may reuse: the conversation must end with it, or with it and the answer being replaced. */
  static retryTarget(prior: ChatMessage[], retryOf: string, content: string): number | null {
    let i = prior.length - 1;
    if (prior[i]?.role === 'assistant' && prior[i].id === retryOf) i -= 1;
    return i >= 0 && prior[i].role === 'user' && prior[i].content === content ? i : null;
  }

  private async streamTurn(user: User, token: string, dto: ChatDto, res: Response, hold: (id: string) => void): Promise<void> {
    await this.ai.requireEnabled();

    const prep = await this.db.write(async (m) => {
      let conv: Conversation;
      if (dto.conversationId) {
        conv = await findOwned(m, Conversation, user.id, dto.conversationId, 'Conversation');
      } else {
        conv = m.create(Conversation, { userId: user.id, title: titleFrom(dto.message ?? ''), pendingAction: null });
        await m.save(conv);
        hold(conv.id);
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
      let seq = (prior.at(-1)?.seq ?? 0) + 1;
      const now = new Date().toISOString();
      const reuse = dto.retryOf && dto.conversationId && dto.message ? ChatService.retryTarget(prior, dto.retryOf, content) : null;
      if (reuse !== null) {
        // Regenerate/retry: the user message is already stored; the answer it replaces (stopped or failed) goes.
        const replaced = prior.slice(reuse + 1);
        if (replaced.length) await m.delete(ChatMessage, { userId: user.id, conversationId: conv.id, id: In(replaced.map((r) => r.id)) });
        seq = prior[reuse].seq;
        prior.splice(reuse);
      } else {
        await m.save(m.create(ChatMessage, { userId: user.id, conversationId: conv.id, role: 'user', content, events: [], seq, createdAt: now }));
      }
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
    // The assistant message id is allocated up front so the client can rate/link the answer it is watching.
    const assistantId = randomUUID();
    res.write(sseFrame({ type: 'conversation', conversationId: prep.conv.id, messageId: assistantId }));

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
    // Set when the passed-through bytes stopped inside a frame: our own frame must not be glued onto it
    // ("data: {partial" + "data: {error}" is one unreadable event, so the client never saw the error).
    let midFrame = false;
    const emit = (event: Record<string, unknown>) => {
      collector.record(event);
      if (clientGone || res.writableEnded) return;
      if (midFrame) {
        res.write('\n\n');
        midFrame = false;
      }
      res.write(sseFrame(event));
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
        midFrame = collector.midFrame;
        collector.end();
        if (!clientGone && !collector.sawDone) {
          emit({ type: 'error', message: 'The AI stream ended unexpectedly. Please try again.' });
          emit({ type: 'done' });
        }
      }
    } catch (err) {
      midFrame = collector.midFrame;
      collector.end();
      if (!clientGone) {
        if (!(err instanceof AiUnreachableError) && !(err instanceof HttpException)) this.logger.warn(`Agent stream failed: ${String(err)}`);
        emit({ type: 'error', message: ChatService.errorText(err) });
        emit({ type: 'done' });
      }
    } finally {
      res.off('close', onClose);
      // Save before ending the response: the client may act on the stream's end at once (approve the confirmation
      // it just got, reload the conversation, refetch the title), which must find the answer already stored.
      await this.persist(user, prep.conv.id, assistantId, prep.seq + 1, collector, collector.bytes === 0 ? prep.pending : null).catch((e) =>
        this.logger.error(`Failed to save the assistant message: ${String(e)}`),
      );
      if (!res.writableEnded) res.end();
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
  private async persist(user: User, conversationId: string, id: string, seq: number, c: StreamCollector, restorePending: PendingAction | null): Promise<void> {
    await this.db.write(async (m) => {
      const conv = await m.findOne(Conversation, { where: { id: conversationId, userId: user.id } });
      if (!conv) return; // deleted meanwhile
      const now = new Date().toISOString();
      if (c.text || c.events.length) {
        await m.save(
          m.create(ChatMessage, { id, userId: user.id, conversationId, role: 'assistant', content: c.text, events: c.events, run: c.run, feedback: null, seq, createdAt: now }),
        );
      }
      if (c.title && conv.titleSource !== 'user') {
        conv.title = c.title;
        conv.titleSource = 'ai';
      }
      if (c.confirm) conv.pendingAction = c.confirm;
      else if (restorePending) conv.pendingAction = restorePending;
      conv.updatedAt = now;
      await m.save(conv);
    });
  }
}
