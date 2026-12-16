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
 */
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
