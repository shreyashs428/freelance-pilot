import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { IsDateOnly } from '../common/validation/validators';

export class TimesheetQueryDto {
  @ApiPropertyOptional({ description: 'Local date, inclusive (default: Monday of this week)' }) @IsOptional() @IsDateOnly() from?: string;
  @ApiPropertyOptional({ description: 'Local date, inclusive (default: from + 6 days)' }) @IsOptional() @IsDateOnly() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ description: 'Client: time on their projects or their tasks' }) @IsOptional() @IsUUID() prospectId?: string;
  @ApiPropertyOptional({ enum: ['all', 'billable', 'non_billable'] }) @IsOptional() @IsIn(['all', 'billable', 'non_billable']) billable?: 'all' | 'billable' | 'non_billable';
}
