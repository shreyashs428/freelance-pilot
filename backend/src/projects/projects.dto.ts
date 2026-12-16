import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { PROJECT_STATUSES, type ProjectStatus } from '../common/enums';
import { IsDateOnly, IsOptionalNotNull, Trim } from '../common/validation/validators';

export class CreateProjectDto {
  @ApiProperty() @Trim() @IsString() @Length(1, 200) name: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(20000) description?: string | null;
  @ApiPropertyOptional({ enum: PROJECT_STATUSES }) @IsOptionalNotNull() @IsIn(PROJECT_STATUSES) status?: ProjectStatus;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() prospectId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1e10) budget?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1e6) hourlyRate?: number | null;
  @ApiPropertyOptional({ example: '#6366f1' })
  @IsOptionalNotNull()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be a hex color like #6366f1' })
  color?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateOnly() startDate?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateOnly() dueDate?: string | null;
}

export class UpdateProjectDto extends PartialType(CreateProjectDto, { skipNullProperties: false }) {}

export class ProjectQueryDto {
  @IsOptional() @IsIn(PROJECT_STATUSES) status?: ProjectStatus;
}
