import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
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
import {
  ACTIVITY_TYPES,
  PROSPECT_SOURCES,
  PROSPECT_STAGES,
  type ActivityType,
  type ProspectSource,
  type ProspectStage,
} from '../common/enums';
import { IsOptionalNotNull, IsTags, Trim } from '../common/validation/validators';
import { Transform } from 'class-transformer';

const emptyToNull = Transform(({ value }) => (typeof value === 'string' && !value.trim() ? null : typeof value === 'string' ? value.trim() : value));

export class CreateProspectDto {
  @ApiProperty() @Trim() @IsString() @Length(1, 200) name: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @emptyToNull @IsString() @MaxLength(200) company?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @emptyToNull @IsEmail({}, { message: 'email must be a valid email address' }) @MaxLength(254) email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @emptyToNull @IsString() @MaxLength(50) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @emptyToNull @IsString() @MaxLength(500) website?: string | null;
  @ApiPropertyOptional({ enum: PROSPECT_SOURCES }) @IsOptionalNotNull() @IsIn(PROSPECT_SOURCES) source?: ProspectSource;
  @ApiPropertyOptional({ enum: PROSPECT_STAGES }) @IsOptionalNotNull() @IsIn(PROSPECT_STAGES) stage?: ProspectStage;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1e10) value?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) @IsOptionalNotNull() @IsInt() @Min(0) @Max(100) probability?: number;
  @ApiPropertyOptional({ type: [String] }) @IsTags() tags?: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(20000) notes?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(1000) lostReason?: string | null;
}

export class UpdateProspectDto extends PartialType(CreateProspectDto, { skipNullProperties: false }) {}

export class ProspectQueryDto {
  @IsOptional() @IsIn(PROSPECT_STAGES) stage?: ProspectStage;
  @IsOptional() @IsIn(PROSPECT_SOURCES) source?: ProspectSource;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
}

export class ReorderProspectItemDto {
  @IsUUID() id: string;
  @IsIn(PROSPECT_STAGES) stage: ProspectStage;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-1e9) @Max(1e9) position: number;
}

export class ReorderProspectsDto {
  @ApiProperty({ type: [ReorderProspectItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => ReorderProspectItemDto)
  items: ReorderProspectItemDto[];
}

export class CreateActivityDto {
  @ApiProperty({ enum: ACTIVITY_TYPES }) @IsIn(ACTIVITY_TYPES) type: ActivityType;
  @ApiProperty() @Trim() @IsString() @Length(1, 20000) content: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsISO8601({ strict: true }, { message: 'occurredAt must be an ISO-8601 timestamp' }) occurredAt?: string;
}
