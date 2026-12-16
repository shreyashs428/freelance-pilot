import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { CreateFollowUpDto, FollowUpQueryDto, UpdateFollowUpDto } from './follow-ups.dto';
import { FollowUpsService } from './follow-ups.service';

@ApiTags('follow-ups')
@ApiBearerAuth()
@Controller('follow-ups')
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: FollowUpQueryDto) {
    return this.followUps.list(user, query);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateFollowUpDto) {
    return this.followUps.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateFollowUpDto) {
    return this.followUps.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.followUps.remove(user, id);
  }
}
