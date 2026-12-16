import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { CreateTimeEntryDto, StartTimerDto, TimeEntryQueryDto, UpdateTimeEntryDto } from './time-entries.dto';
import { TimeEntriesService } from './time-entries.service';

/** Sends a JSON body even for `null` (Express would otherwise send an empty body). */
function sendJson(res: Response, value: unknown) {
  res.status(200).type('application/json').send(JSON.stringify(value ?? null));
}

@ApiTags('time-entries')
@ApiBearerAuth()
@Controller('time-entries')
export class TimeEntriesController {
  constructor(private readonly entries: TimeEntriesService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: TimeEntryQueryDto) {
    return this.entries.list(user, query);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateTimeEntryDto) {
    return this.entries.create(user, dto);
  }

  @Get('running')
  async running(@CurrentUser() user: User, @Res() res: Response) {
    sendJson(res, await this.entries.running(user));
  }

  @Post('start')
  start(@CurrentUser() user: User, @Body() dto: StartTimerDto) {
    return this.entries.start(user, dto);
  }

  @Post('stop')
  @HttpCode(200)
  async stop(@CurrentUser() user: User, @Res() res: Response) {
    sendJson(res, await this.entries.stop(user));
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateTimeEntryDto) {
    return this.entries.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.entries.remove(user, id);
  }
}
