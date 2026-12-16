import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import { RagSyncService } from '../../ai/rag-sync.service';
import { RAG_SYNC_KEY } from '../decorators/rag-sync.decorator';
import type { AuthedRequest } from '../types';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** After a successful mutating request on a `@RagSync()` controller, schedule a RAG index sync. */
@Injectable()
export class RagSyncInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly ragSync: RagSyncService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const enabled = this.reflector.getAllAndOverride<boolean>(RAG_SYNC_KEY, [context.getHandler(), context.getClass()]);
    if (!enabled || !MUTATING.has(req.method)) return next.handle();
    return next.handle().pipe(
      tap(() => {
        if (req.user?.id) this.ragSync.notify(req.user.id, req.accessToken);
      }),
    );
  }
}
