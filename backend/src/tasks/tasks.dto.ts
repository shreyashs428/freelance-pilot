import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from '../common/enums';
import { RECURRENCE_FREQS, type RecurrenceFreq } from './recurrence';
import { IsDateOnly, IsOptionalNotNull, IsTags, ToBoolean, Trim } from '../common/validation/validators';

export class RecurrenceDto {
  @ApiProperty({ enum: RECURRENCE_FREQS })
  @IsIn(RECURRENCE_FREQS)
  freq: RecurrenceFreq;

  @ApiPropertyOptional({ minimum: 1, maximum: 365, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  interval?: number;

  @ApiPropertyOptional({ type: [Number], description: 'Weekly only: ISO weekdays 1 (Mon) … 7 (Sun).' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays?: number[];

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 31, description: 'Monthly only; defaults to the due date’s day.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  monthDay?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '2027-06-30' })
  @IsOptional()
  @IsDateOnly()
  until?: string | null;
}

export class CreateTaskDto {
  @ApiProperty({ maxLength: 300 })
  @Trim()
  @IsString()
  @Length(1, 300)
  title: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @ApiPropertyOptional({ enum: TASK_STATUSES })
  @IsOptionalNotNull()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TASK_PRIORITIES })
  @IsOptionalNotNull()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-31' })
  @IsOptional()
  @IsDateOnly()
  dueDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  estimateMinutes?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  prospectId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsTags()
  tags?: string[];

  @ApiPropertyOptional({ type: RecurrenceDto, nullable: true, description: 'Repeat rule; null stops repeating.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => RecurrenceDto)
  recurrence?: RecurrenceDto | null;
}

export class UpdateTaskDto extends PartialType(CreateTaskDto, { skipNullProperties: false }) {}

export class TaskQueryDto {
  @IsOptional() @IsIn(TASK_STATUSES) status?: TaskStatus;
  @IsOptional() @IsIn(TASK_PRIORITIES) priority?: TaskPriority;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() prospectId?: string;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsIn(['today', 'overdue', 'week', 'none']) due?: 'today' | 'overdue' | 'week' | 'none';
  @ApiPropertyOptional({ description: 'Only tasks with this tag (case-insensitive).' })
  @IsOptional() @IsString() @MaxLength(40) tag?: string;
  @ApiPropertyOptional({ type: Boolean, description: 'true: only repeating tasks; false: only one-off tasks.' })
  @IsOptional()
  @ToBoolean()
  @IsIn([true, false], { message: 'recurring must be true or false' })
  recurring?: boolean;
  @ApiPropertyOptional({ type: Boolean, description: 'Default true. Pass false to exclude done tasks.' })
  @IsOptional()
  @ToBoolean()
  @IsIn([true, false], { message: 'includeDone must be true or false' })
  includeDone?: boolean;
}

export class ReorderTaskItemDto {
  @IsUUID() id: string;
  @IsIn(TASK_STATUSES) status: TaskStatus;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-1e9) @Max(1e9) position: number;
}

export class ReorderTasksDto {
  @ApiProperty({ type: [ReorderTaskItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => ReorderTaskItemDto)
  items: ReorderTaskItemDto[];
}

export const BULK_TASK_ACTIONS = ['update', 'delete'] as const;

export class BulkTaskPatchDto {
  @IsOptionalNotNull() @IsIn(TASK_STATUSES) status?: TaskStatus;
  @IsOptionalNotNull() @IsIn(TASK_PRIORITIES) priority?: TaskPriority;
  @IsOptional() @IsDateOnly() dueDate?: string | null;
  @IsOptional() @IsUUID() projectId?: string | null;
  @IsOptional() @IsUUID() prospectId?: string | null;
  @ApiPropertyOptional({ type: [String], description: 'Replaces the tags.' }) @IsTags() tags?: string[];
  @ApiPropertyOptional({ type: [String], description: 'Added to the existing tags.' }) @IsTags() addTags?: string[];
}

export class BulkTasksDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids: string[];

  @ApiProperty({ enum: BULK_TASK_ACTIONS })
  @IsIn(BULK_TASK_ACTIONS)
  action: (typeof BULK_TASK_ACTIONS)[number];

  @ApiPropertyOptional({ type: BulkTaskPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkTaskPatchDto)
  patch?: BulkTaskPatchDto;
}
