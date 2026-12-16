import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { IsDateOnly, IsOptionalNotNull, IsTimestamp } from '../common/validation/validators';

export class StartTimerDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() taskId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() projectId?: string | null;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsBoolean() billable?: boolean;
}

export class CreateTimeEntryDto extends StartTimerDto {
  @ApiProperty() @IsTimestamp() startedAt: string;
  @ApiProperty() @IsTimestamp() endedAt: string;
}

export class UpdateTimeEntryDto extends StartTimerDto {
  @ApiPropertyOptional() @IsOptionalNotNull() @IsTimestamp() startedAt?: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsTimestamp() endedAt?: string;
}

export class TimeEntryQueryDto {
  @ApiPropertyOptional({ description: 'Local date (user timezone), inclusive' }) @IsOptional() @IsDateOnly() from?: string;
  @ApiPropertyOptional({ description: 'Local date (user timezone), inclusive' }) @IsOptional() @IsDateOnly() to?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() taskId?: string;
}
