import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthedRequest } from '../types';
import { UsersService } from '../../users/users.service';

export interface JwtPayload {
  sub: string;
  email: string;
  /** Session version: must equal the user's `sessionVersion` (missing = 0, tokens issued before Round 5). */
  sv?: number;
}

/** A token stays valid only until the user changes their password or signs out everywhere. */
export function sessionIsCurrent(payload: Pick<JwtPayload, 'sv'>, user: { sessionVersion?: number | null }): boolean {
  return (Number(payload.sv) || 0) === (Number(user.sessionVersion) || 0);
}

export function bearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(value);
  return m ? m[1] : null;
}

/** Global guard: every route needs a valid Bearer JWT unless marked `@Public()`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new UnauthorizedException('Missing bearer token');
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const user = payload?.sub ? await this.users.findById(payload.sub) : null;
    if (!user || !sessionIsCurrent(payload, user)) throw new UnauthorizedException('Invalid or expired token');
    req.user = user;
    req.accessToken = token;
    return true;
  }
}
