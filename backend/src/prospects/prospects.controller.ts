import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RagSync } from '../common/decorators/rag-sync.decorator';
import type { User } from '../users/user.entity';
import { AnalyticsQueryDto, CreateActivityDto, CreateProspectDto, MergeProspectDto, ProspectQueryDto, ReorderProspectsDto, UpdateProspectDto } from './prospects.dto';
import { ProspectsService } from './prospects.service';

@ApiTags('prospects')
@ApiBearerAuth()
@RagSync()
@Controller('prospects')
export class ProspectsController {
  constructor(private readonly prospects: ProspectsService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: ProspectQueryDto) {
    return this.prospects.list(user, query);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateProspectDto) {
    return this.prospects.create(user, dto);
  }

  @Post('reorder')
  @HttpCode(200)
  reorder(@CurrentUser() user: User, @Body() dto: ReorderProspectsDto) {
    return this.prospects.reorder(user, dto);
  }

  @Get('analytics')
  analytics(@CurrentUser() user: User, @Query() query: AnalyticsQueryDto) {
    return this.prospects.analytics(user, query);
  }

  @Get('duplicates')
  duplicates(@CurrentUser() user: User) {
    return this.prospects.duplicates(user);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.prospects.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateProspectDto) {
    return this.prospects.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.prospects.remove(user, id);
  }

  @Post(':id/merge')
  @HttpCode(200)
  merge(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: MergeProspectDto) {
    return this.prospects.merge(user, id, dto);
  }

  @Get(':id/activities')
  activities(@CurrentUser() user: User, @Param('id') id: string) {
    return this.prospects.listActivities(user, id);
  }

  @Post(':id/activities')
  addActivity(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: CreateActivityDto) {
    return this.prospects.addActivity(user, id, dto);
  }
}
