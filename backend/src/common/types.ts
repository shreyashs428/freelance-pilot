import type { Request } from 'express';
import type { User } from '../users/user.entity';

export interface AuthedRequest extends Request {
  user: User;
  accessToken: string;
}

export interface OkResponse {
  ok: true;
}
