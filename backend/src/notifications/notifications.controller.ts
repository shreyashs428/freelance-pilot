import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { MarkNotificationsDto } from './notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** Live feed: overdue/due tasks and follow-ups, overdue invoices, long timers, project deadlines. */
  @Get()
  feed(@CurrentUser() user: User) {
    return this.notifications.feed(user);
  }

  @Post('read')
  @HttpCode(200)
  read(@CurrentUser() user: User, @Body() dto: MarkNotificationsDto) {
    if (!dto.all && !dto.ids?.length) throw new BadRequestException('Pass ids or all: true');
    return this.notifications.markRead(user, dto);
  }

  @Post('unread')
  @HttpCode(200)
  unread(@CurrentUser() user: User, @Body() dto: MarkNotificationsDto) {
    if (!dto.ids?.length) throw new BadRequestException('Pass ids');
    return this.notifications.markUnread(user, dto.ids);
  }
}
