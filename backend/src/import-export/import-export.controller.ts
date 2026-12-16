import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RagSync } from '../common/decorators/rag-sync.decorator';
import { localDate, safeTimezone } from '../common/utils/time';
import type { User } from '../users/user.entity';
import { ImportCommitDto, ImportPreviewDto } from './import-export.dto';
import { ImportExportService } from './import-export.service';
import { IMPORT_ENTITIES, type ImportEntity } from './import-spec';

function entityOf(value: string): ImportEntity {
  if (!(IMPORT_ENTITIES as readonly string[]).includes(value)) throw new BadRequestException(`entity must be one of ${IMPORT_ENTITIES.join(', ')}`);
  return value as ImportEntity;
}

@ApiTags('import-export')
@ApiBearerAuth()
@Controller()
export class ImportExportController {
  constructor(private readonly service: ImportExportService) {}

  /** CSV download (UTF-8 with BOM, formula-safe). */
  @Get('export/:entity')
  async export(@CurrentUser() user: User, @Param('entity') entity: string, @Res({ passthrough: true }) res: Response): Promise<string> {
    const kind = entityOf(entity);
    const csv = await this.service.exportCsv(user, kind);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}-${localDate(new Date(), safeTimezone(user.timezone))}.csv"`);
    return csv;
  }

  @Post('import/:entity/preview')
  @HttpCode(200)
  preview(@CurrentUser() user: User, @Param('entity') entity: string, @Body() dto: ImportPreviewDto) {
    return this.service.preview(user, entityOf(entity), dto);
  }

  @Post('import/:entity')
  @HttpCode(200)
  @RagSync()
  commit(@CurrentUser() user: User, @Param('entity') entity: string, @Body() dto: ImportCommitDto) {
    return this.service.commit(user, entityOf(entity), dto);
  }
}
