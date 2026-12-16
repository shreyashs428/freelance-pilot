import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { AppConfig } from '../../config/app-config';
import type { AuthedRequest } from '../types';
import { RateWindow } from './rate-window';

/**
 * Per-user budget for routes that call a language model or a paid embedding API (chat, insights,
 * briefing, breakdown, email drafts, proposals, knowledge search and reindex): AI_RATE_LIMIT
 * requests per minute per account, shared by all of them.
 * Runs after the global JWT guard, so the key is the user id rather than an IP address.
 *
 * Round 10: answering a confirmation (`POST /ai/chat` with `action` and no `message`) is not a new request: it
 * finishes the turn that was counted when the message was sent, and needs a pending action to exist. It used to
 * count, so a user at the limit could not approve or cancel the action the copilot had just proposed.
 */
export function isConfirmationAnswer(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as { action?: unknown; message?: unknown };
  return !!b.action && typeof b.action === 'object' && (b.message === undefined || b.message === null);
}

@Injectable()
export class AiRateLimitGuard implements CanActivate {
  private readonly window: RateWindow;

  constructor(config: AppConfig) {
    this.window = new RateWindow(config.aiRateLimit, 60_000);
  }

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const req = http.getRequest<AuthedRequest>();
    const res = http.getResponse<Response>();
    const key = req.user?.id ?? req.ip ?? 'anonymous';
    if (isConfirmationAnswer(req.body)) {
      res.setHeader('X-RateLimit-Remaining-AI', String(this.window.remaining(key)));
      return true;
    }
    const decision = this.window.hit(key);
    res.setHeader('X-RateLimit-Remaining-AI', String(decision.remaining));
    if (decision.allowed) return true;
    res.setHeader('Retry-After', String(decision.retryAfter));
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: `You are sending AI requests too quickly. Try again in ${decision.retryAfter} s.`,
        error: 'AI_RATE_LIMITED',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
