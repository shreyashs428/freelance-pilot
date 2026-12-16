import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { IsDateOnly, IsOptionalNotNull } from '../common/validation/validators';

const iso = { message: (a: { property: string }) => `${a.property} must be an ISO-8601 timestamp` };

export class StartTimerDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() taskId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() projectId?: string | null;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsBoolean() billable?: boolean;
}

export class CreateTimeEntryDto extends StartTimerDto {
  @ApiProperty() @IsISO8601({ strict: true }, iso) startedAt: string;
  @ApiProperty() @IsISO8601({ strict: true }, iso) endedAt: string;
}

export class UpdateTimeEntryDto extends StartTimerDto {
  @ApiPropertyOptional() @IsOptionalNotNull() @IsISO8601({ strict: true }, iso) startedAt?: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsISO8601({ strict: true }, iso) endedAt?: string;
}

export class TimeEntryQueryDto {
  @ApiPropertyOptional({ description: 'Local date (user timezone), inclusive' }) @IsOptional() @IsDateOnly() from?: string;
  @ApiPropertyOptional({ description: 'Local date (user timezone), inclusive' }) @IsOptional() @IsDateOnly() to?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() taskId?: string;
}
