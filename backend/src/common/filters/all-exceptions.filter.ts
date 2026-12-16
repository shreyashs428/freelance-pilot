import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { STATUS_CODES } from 'http';
import type { Response } from 'express';

export interface ErrorBody {
  statusCode: number;
  message: string | string[];
  error: string;
}

function defaultError(status: number): string {
  return STATUS_CODES[status] ?? 'Error';
}

/** The `message` of a `429` from the general and sign-in rate limits. */
export function tooManyRequestsMessage(retryAfterSeconds: number): string {
  const s = Math.max(1, Math.ceil(Number(retryAfterSeconds) || 0));
  return `Too many requests. Try again in ${s} second${s === 1 ? '' : 's'}.`;
}

type HttpErrorLike = { status?: unknown; statusCode?: unknown; expose?: boolean; message?: string; type?: string } | null;

/** body-parser errors (`type` set): a fixed message instead of the parser's own text. */
function bodyParserMessage(e: HttpErrorLike): string | null {
  if (e?.type === 'entity.parse.failed') return 'Malformed JSON body';
  if (e?.type === 'entity.too.large') return 'Request body is too large';
  return null;
}

/** Normalises anything thrown into `{ statusCode, message: string | string[], error: string }`. */
export function toErrorBody(exception: unknown): ErrorBody {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    // Nest's Express adapter wraps body-parser errors in an HttpException carrying the original as
    // `cause`, with the parser's own text ("Expected property name or '}' in JSON at position 1").
    const parser = status < 500 ? bodyParserMessage(exception.cause as HttpErrorLike) : null;
    if (parser) return { statusCode: status, message: parser, error: defaultError(status) };
    const res = exception.getResponse();
    if (typeof res === 'string') return { statusCode: status, message: res, error: defaultError(status) };
    const obj = (res ?? {}) as Record<string, unknown>;
    let message: string | string[];
    if (Array.isArray(obj.message)) message = obj.message.map((m) => String(m));
    else if (typeof obj.message === 'string' && obj.message) message = obj.message;
    else message = exception.message || defaultError(status);
    const error = typeof obj.error === 'string' && obj.error ? obj.error : defaultError(status);
    return { statusCode: status, message, error };
  }
  // body-parser / express errors carry `status` (+ `expose` when safe to show)
  const e = exception as HttpErrorLike;
  const status = Number(e?.status ?? e?.statusCode);
  if (e && Number.isInteger(status) && status >= 400 && status < 500) {
    const message = bodyParserMessage(e) ?? (e.expose && e.message ? e.message : defaultError(status));
    return { statusCode: status, message, error: defaultError(status) };
  }
  return { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error', error: defaultError(500) };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = toErrorBody(exception);
    if (body.statusCode >= 500 && !(exception instanceof HttpException)) {
      this.logger.error(exception instanceof Error ? (exception.stack ?? exception.message) : String(exception));
    }
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    res.status(body.statusCode).json(body);
  }
}
