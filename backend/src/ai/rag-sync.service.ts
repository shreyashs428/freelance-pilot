import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { AiClient } from './ai-client.service';

/**
 * Keeps the AI service's RAG index fresh: after a change to docs/prospects/activities/tasks/projects
 * it fires `POST {AI}/v1/rag/sync {userToken}` — at most once per debounce window per user (the
 * latest token wins), with a 3 s timeout. Fire-and-forget: failures are swallowed (debug log).
 * Tokens are held in memory only until the call is made and are never logged.
 */
@Injectable()
export class RagSyncService implements OnModuleDestroy {
  private readonly logger = new Logger('RagSync');
  private readonly pending = new Map<string, { token: string; timer: NodeJS.Timeout }>();

  constructor(
    private readonly config: AppConfig,
    private readonly ai: AiClient,
  ) {}

  notify(userId: string, token: string | undefined): void {
    if (!token || !userId) return;
    const existing = this.pending.get(userId);
    if (existing) {
      existing.token = token;
      return;
    }
    const timer = setTimeout(() => void this.fire(userId), this.config.ragSyncDebounceMs);
    timer.unref?.();
    this.pending.set(userId, { token, timer });
  }

  private async fire(userId: string): Promise<void> {
    const entry = this.pending.get(userId);
    this.pending.delete(userId);
    if (!entry) return;
    try {
      const res = await fetch(`${this.ai.baseUrl}/v1/rag/sync`, {
        method: 'POST',
        headers: this.ai.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ userToken: entry.token }),
        signal: AbortSignal.timeout(3_000),
      });
      await res.text().catch(() => undefined);
      if (!res.ok) this.logger.debug(`RAG sync for user ${userId.slice(0, 8)} answered HTTP ${res.status}`);
    } catch (err) {
      this.logger.debug(`RAG sync for user ${userId.slice(0, 8)} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Test helper: number of users with a sync scheduled. */
  get scheduled(): number {
    return this.pending.size;
  }

  onModuleDestroy(): void {
    for (const { timer } of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }
}
