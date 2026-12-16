import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OnboardingDto } from '../auth/auth.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { OnboardingService } from './onboarding.service';

@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  /** Getting-started checklist computed from the account's data. */
  @Get()
  get(@CurrentUser() user: User) {
    return this.onboarding.get(user);
  }

  /** Hide or show the checklist. */
  @Patch()
  update(@CurrentUser() user: User, @Body() dto: OnboardingDto) {
    return this.onboarding.setDismissed(user, dto.dismissed);
  }
}
