import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { toCsv } from '../common/utils/csv';
import type { User } from '../users/user.entity';
import { TimesheetQueryDto } from './reports.dto';
import { ReportsService } from './reports.service';
import { timesheetCsvRows } from './timesheet';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Client-ready timesheet: finished time in a date range, by day, project and task, with billable amounts. */
  @Get('timesheet')
  timesheet(@CurrentUser() user: User, @Query() q: TimesheetQueryDto) {
    return this.reports.timesheet(user, q);
  }

  /** The same timesheet as a CSV download (UTF-8 with BOM, formula-safe). */
  @Get('timesheet.csv')
  async timesheetCsv(@CurrentUser() user: User, @Query() q: TimesheetQueryDto, @Res({ passthrough: true }) res: Response): Promise<string> {
    const sheet = await this.reports.timesheet(user, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="timesheet-${sheet.from}-to-${sheet.to}.csv"`);
    return toCsv(timesheetCsvRows(sheet, sheet.currency));
  }
}
