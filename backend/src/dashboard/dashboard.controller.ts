import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { DashboardService } from './dashboard.service';
import { NextActionsService } from './next-actions.service';

export class NextActionsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) limit?: number;
}

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly nextActions: NextActionsService,
  ) {}

  @Get()
  get(@CurrentUser() user: User) {
    return this.dashboard.get(user);
  }

  /** Ranked, deterministic "what should I do next" list (works without AI). */
  @Get('next-actions')
  next(@CurrentUser() user: User, @Query() q: NextActionsQueryDto) {
    return this.nextActions.get(user, q.limit ?? 8);
  }
}
