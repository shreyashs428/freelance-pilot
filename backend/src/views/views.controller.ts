import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { CreateViewDto, UpdateViewDto, ViewQueryDto } from './views.dto';
import { ViewsService } from './views.service';

@ApiTags('views')
@ApiBearerAuth()
@Controller('views')
export class ViewsController {
  constructor(private readonly views: ViewsService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() q: ViewQueryDto) {
    return this.views.list(user, q);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateViewDto) {
    return this.views.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateViewDto) {
    return this.views.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.views.remove(user, id);
  }
}
