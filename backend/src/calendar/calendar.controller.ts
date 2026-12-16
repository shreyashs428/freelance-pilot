import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RagSync } from '../common/decorators/rag-sync.decorator';
import type { User } from '../users/user.entity';
import { CalendarQueryDto, RescheduleDto } from './calendar.dto';
import { CalendarService } from './calendar.service';

@ApiTags('calendar')
@ApiBearerAuth()
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /** Tasks, follow-ups, invoice due dates and project deadlines between two local dates. */
  @Get()
  range(@CurrentUser() user: User, @Query() q: CalendarQueryDto) {
    return this.calendar.range(user, q);
  }

  /** Drag-to-reschedule: moves one item to another day (follow-ups keep their time). */
  @Post('reschedule')
  @HttpCode(200)
  @RagSync()
  reschedule(@CurrentUser() user: User, @Body() dto: RescheduleDto) {
    return this.calendar.reschedule(user, dto);
  }
}
