import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/app-config';

export interface AiStatus {
  enabled: boolean;
  providers: string[];
  primary: string | null;
}

export const AI_DISABLED_BODY = { statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' } as const;

export function aiDisabled(): HttpException {
  return new HttpException({ ...AI_DISABLED_BODY }, HttpStatus.SERVICE_UNAVAILABLE);
}

/** Thrown when the AI service cannot be reached at all (connection refused, DNS…). */
export class AiUnreachableError extends Error {
  constructor(cause?: unknown) {
    super('The AI service is unreachable');
    this.name = 'AiUnreachableError';
    this.cause = cause;
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

/**
 * Maps an error answer of the AI service (`{"detail":{"error","message"}}`, FastAPI validation
 * lists, or anything else) to the backend error shape, keeping the status where it makes sense.
 */
export function mapAiError(status: number, bodyText: string): HttpException {
  let detail: unknown;
  try {
    detail = (JSON.parse(bodyText) as { detail?: unknown })?.detail;
  } catch {
    detail = undefined;
  }
  let code = status >= 500 ? 'AI_FAILED' : 'AI_ERROR';
  let message: string | string[] = 'The AI service failed to answer';
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const d = detail as { error?: unknown; message?: unknown };
    if (typeof d.error === 'string' && d.error) code = d.error;
    if (typeof d.message === 'string' && d.message) message = d.message;
  } else if (Array.isArray(detail)) {
    code = 'AI_INVALID_REQUEST';
    message = detail.map((e: { msg?: unknown; loc?: unknown }) =>
      [Array.isArray(e?.loc) ? e.loc.join('.') : null, typeof e?.msg === 'string' ? e.msg : 'invalid'].filter(Boolean).join(': '),
    );
  } else if (typeof detail === 'string' && detail) {
    message = detail;
  }
  // The internal key was rejected: a server misconfiguration, never the end user's session.
  if (status === 401 && code !== 'SESSION_EXPIRED') {
    return new HttpException({ statusCode: 502, message: 'The backend could not authenticate with the AI service (check AI_SERVICE_KEY)', error: 'AI_AUTH_FAILED' }, 502);
  }
  if (code === 'AI_DISABLED') return aiDisabled();
  const httpStatus = status >= 400 && status < 600 ? status : 502;
  return new HttpException({ statusCode: httpStatus, message, error: code }, httpStatus);
}

/** HTTP client for the FastAPI AI service (Node's built-in fetch). */
@Injectable()
export class AiClient {
  private readonly logger = new Logger('AiClient');
  private statusCache: { value: AiStatus; expires: number } | null = null;
  private statusInflight: Promise<AiStatus> | null = null;

  constructor(private readonly config: AppConfig) {}

  get baseUrl(): string {
    return this.config.aiServiceUrl;
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json', ...extra };
    if (this.config.aiServiceKey) h['X-Internal-Key'] = this.config.aiServiceKey;
    return h;
  }

  /** `GET /health`, cached (30 s on success, 5 s when unreachable). Never throws. */
  async status(force = false): Promise<AiStatus> {
    const now = Date.now();
    if (!force && this.statusCache && this.statusCache.expires > now) return this.statusCache.value;
    if (this.statusInflight) return this.statusInflight;
    this.statusInflight = (async () => {
      let value: AiStatus = { enabled: false, providers: [], primary: null };
      let ttl = Math.min(5_000, this.config.aiStatusCacheMs);
      try {
        const res = await fetch(`${this.baseUrl}/health`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2_000) });
        if (res.ok) {
          const body = (await res.json()) as { aiEnabled?: unknown; providers?: unknown; primary?: unknown };
          const providers = Array.isArray(body.providers) ? body.providers.filter((p): p is string => typeof p === 'string') : [];
          value = {
            enabled: body.aiEnabled === true,
            providers,
            primary: typeof body.primary === 'string' ? body.primary : null,
          };
          ttl = this.config.aiStatusCacheMs;
        }
      } catch (err) {
        this.logger.debug(`AI health check failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      this.statusCache = { value, expires: Date.now() + ttl };
      return value;
    })().finally(() => (this.statusInflight = null));
    return this.statusInflight;
  }

  invalidateStatus(): void {
    this.statusCache = null;
  }

  /**
   * `mapAiError` for an answer of this service. A `503 AI_DISABLED` means the AI service has no
   * provider (any more), so the cached on/off state is dropped: otherwise `GET /api/ai/status` kept
   * saying "enabled" for up to AI_STATUS_CACHE_MS and the web app showed the copilot again.
   */
  mapError(status: number, bodyText: string): HttpException {
    const err = mapAiError(status, bodyText);
    if (err.getStatus() === HttpStatus.SERVICE_UNAVAILABLE && (err.getResponse() as { error?: unknown })?.error === AI_DISABLED_BODY.error) {
      this.invalidateStatus();
    }
    return err;
  }

  /** Throws 503 AI_DISABLED unless the AI service reports a configured provider. */
  async requireEnabled(): Promise<void> {
    if (!(await this.status()).enabled) throw aiDisabled();
  }

  private async send(path: string, init: RequestInit & { timeoutMs?: number }): Promise<Response> {
    const signals = [AbortSignal.timeout(init.timeoutMs ?? this.config.aiTimeoutMs)];
    if (init.signal) signals.push(init.signal);
    try {
      return await fetch(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.any(signals) });
    } catch (err) {
      if (isAbort(err)) {
        if (init.signal?.aborted) throw err;
        throw new HttpException({ statusCode: 504, message: 'The AI service took too long to answer', error: 'AI_TIMEOUT' }, 504);
      }
      this.invalidateStatus();
      throw new AiUnreachableError(err);
    }
  }

  /** JSON request; maps error answers to `{statusCode, message, error}` HttpExceptions. */
  async request<T>(method: 'GET' | 'POST', path: string, opts: { body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<T> {
    const headers = this.headers(opts.headers);
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.send(path, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      timeoutMs: opts.timeoutMs,
    });
    const text = await res.text();
    if (!res.ok) throw this.mapError(res.status, text);
    if (!text) return null as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new HttpException({ statusCode: 502, message: 'The AI service returned an unreadable response', error: 'AI_FAILED' }, 502);
    }
  }

  /**
   * Asks the AI service to drop the user's retrieval index (account deletion). Best effort: works with
   * AI disabled, gives up after 5 s and never throws. Returns whether the index was purged.
   */
  async purgeRag(userToken: string): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/v1/rag/purge`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ userToken }),
        signal: AbortSignal.timeout(5_000),
      });
      await res.text().catch(() => undefined);
      return res.ok;
    } catch (err) {
      this.logger.debug(`RAG purge failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /** Opens the agent SSE stream. Returns the raw response (caller pipes `body`). */
  openStream(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
    return this.send(path, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body: JSON.stringify(body),
      signal,
      timeoutMs: 15 * 60_000,
    });
  }
}
