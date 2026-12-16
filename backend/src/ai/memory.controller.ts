import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { CreateMemoryDto, MemoryQueryDto, UpdateMemoryDto } from './memory.dto';
import { MemoryService } from './memory.service';

/** Copilot long-term memory. Plain data routes: they work whether or not an LLM is configured. */
@ApiTags('ai')
@ApiBearerAuth()
@Controller('ai/memories')
export class MemoryController {
  constructor(private readonly memories: MemoryService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() q: MemoryQueryDto) {
    return this.memories.list(user, q);
  }

  /** 201 for a new memory, 200 when an identical one already existed (it is refreshed). */
  @Post()
  async create(@CurrentUser() user: User, @Body() dto: CreateMemoryDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.memories.create(user, dto);
    res.status(result.created ? 201 : 200);
    return result;
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateMemoryDto) {
    return this.memories.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.memories.remove(user, id);
  }

  /** Forget everything. */
  @Delete()
  clear(@CurrentUser() user: User) {
    return this.memories.clear(user);
  }
}
