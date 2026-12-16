import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { IsOptionalNotNull, Trim } from '../common/validation/validators';
import { MEMORY_CATEGORIES, MEMORY_SOURCES, type MemoryCategory, type MemorySource } from './agent-memory.entity';

export class CreateMemoryDto {
  @ApiProperty({ maxLength: 500 }) @Trim() @IsString() @Length(3, 500) content: string;
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES }) @IsOptionalNotNull() @IsIn(MEMORY_CATEGORIES) category?: MemoryCategory;
  @ApiPropertyOptional({ enum: MEMORY_SOURCES, description: '`agent` when written by the copilot' }) @IsOptionalNotNull() @IsIn(MEMORY_SOURCES) source?: MemorySource;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsBoolean() pinned?: boolean;
}

export class UpdateMemoryDto {
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptionalNotNull() @Trim() @IsString() @Length(3, 500) content?: string;
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES }) @IsOptionalNotNull() @IsIn(MEMORY_CATEGORIES) category?: MemoryCategory;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsBoolean() pinned?: boolean;
}

export class MemoryQueryDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsIn(MEMORY_CATEGORIES) category?: MemoryCategory;
}
