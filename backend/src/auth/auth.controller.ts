import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { LoginDto, RegisterDto, UpdateMeDto } from './auth.dto';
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
  constructor(private readonly auth: AuthService) {}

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
}
