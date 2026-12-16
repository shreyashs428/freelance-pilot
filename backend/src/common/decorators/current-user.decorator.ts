import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthedRequest } from '../types';

/** The authenticated `User` entity (set by the global JWT guard). */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user;
});

/** The caller's raw bearer token (forwarded to the AI service; never logged). */
export const AccessToken = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().accessToken;
});
