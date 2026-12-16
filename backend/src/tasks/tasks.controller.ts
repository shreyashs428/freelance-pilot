import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RagSync } from '../common/decorators/rag-sync.decorator';
import type { User } from '../users/user.entity';
import { BulkTasksDto, CreateTaskDto, ReorderTasksDto, TaskQueryDto, UpdateTaskDto } from './tasks.dto';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@ApiBearerAuth()
@RagSync()
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: TaskQueryDto) {
    return this.tasks.list(user, query);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateTaskDto) {
    return this.tasks.create(user, dto);
  }

  @Post('reorder')
  @HttpCode(200)
  reorder(@CurrentUser() user: User, @Body() dto: ReorderTasksDto) {
    return this.tasks.reorder(user, dto);
  }

  /** Same change for many tasks, or delete them, in one transaction. */
  @Post('bulk')
  @HttpCode(200)
  bulk(@CurrentUser() user: User, @Body() dto: BulkTasksDto) {
    return this.tasks.bulk(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.tasks.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.tasks.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.tasks.remove(user, id);
  }
}
