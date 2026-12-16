import { Body, Controller, Delete, Get, Header, HttpCode, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AccessToken, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { localDate } from '../common/utils/time';
import { AccountService } from './account.service';
import { ChangePasswordDto, DeleteAccountDto, LoginDto, RegisterDto, UpdateMeDto } from './auth.dto';
import { AuthService } from './auth.service';

/** Stricter rate limit for credential endpoints (AUTH_RATE_LIMIT per minute per IP, default 10). */
const authLimit = () => {
  const n = Number(process.env.AUTH_RATE_LIMIT);
  return Number.isFinite(n) && n > 0 ? n : 10;
};
const AuthThrottle = () => Throttle({ default: { limit: authLimit, ttl: 60_000 } });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
  ) {}

  @Public()
  @AuthThrottle()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @AuthThrottle()
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Public()
  @AuthThrottle()
  @Post('demo')
  @HttpCode(200)
  demo() {
    return this.auth.demo();
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: User) {
    return UsersService.toView(user);
  }

  @ApiBearerAuth()
  @Patch('me')
  updateMe(@CurrentUser() user: User, @Body() dto: UpdateMeDto) {
    return this.auth.updateMe(user, dto);
  }

  /** Re-checks the current password, sets the new one and signs out all other sessions. */
  @ApiBearerAuth()
  @AuthThrottle()
  @Post('password')
  @HttpCode(200)
  changePassword(@CurrentUser() user: User, @Body() dto: ChangePasswordDto) {
    return this.account.changePassword(user, dto);
  }

  /** Signs out every device (all tokens become invalid) and returns a fresh token for this one. */
  @ApiBearerAuth()
  @Post('sessions/revoke')
  @HttpCode(200)
  revokeSessions(@CurrentUser() user: User) {
    return this.account.revokeSessions(user);
  }

  /** Full account export as a JSON download (GDPR-style data portability / personal backup). */
  @ApiBearerAuth()
  @Get('export')
  @Header('Content-Type', 'application/json; charset=utf-8')
  async export(@CurrentUser() user: User, @Res({ passthrough: true }) res: Response) {
    const data = await this.account.export(user);
    res.setHeader('Content-Disposition', `attachment; filename="freelancepilot-export-${localDate(data.exportedAt, user.timezone)}.json"`);
    return data;
  }

  /** Permanently deletes the account and all of its data (password required). */
  @ApiBearerAuth()
  @AuthThrottle()
  @Delete('me')
  @HttpCode(200)
  deleteMe(@CurrentUser() user: User, @AccessToken() token: string, @Body() dto: DeleteAccountDto) {
    return this.account.deleteAccount(user, token, dto);
  }
}
