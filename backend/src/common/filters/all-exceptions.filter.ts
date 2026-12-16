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

/** Normalises anything thrown into `{ statusCode, message: string | string[], error: string }`. */
export function toErrorBody(exception: unknown): ErrorBody {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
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
  const e = exception as { status?: unknown; statusCode?: unknown; expose?: boolean; message?: string; type?: string } | null;
  const status = Number(e?.status ?? e?.statusCode);
  if (e && Number.isInteger(status) && status >= 400 && status < 500) {
    const message =
      e.type === 'entity.parse.failed' ? 'Malformed JSON body' : e.type === 'entity.too.large' ? 'Request body is too large' : e.expose && e.message ? e.message : defaultError(status);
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
