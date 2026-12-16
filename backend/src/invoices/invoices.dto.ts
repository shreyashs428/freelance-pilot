import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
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
import { INVOICE_FILTERS, INVOICE_STATUSES, type InvoiceFilter, type InvoiceStatus } from '../common/enums';
import { IsDateOnly, IsOptionalNotNull, IsTimestamp, ToBoolean, Trim } from '../common/validation/validators';

const money = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 } as const;
const emptyToNull = Transform(({ value }) => (typeof value === 'string' && !value.trim() ? null : value));

export class InvoiceItemDto {
  @ApiPropertyOptional({ description: 'Existing line id (PATCH only): keeps a time line linked to its entries' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty() @Trim() @IsString() @Length(1, 500) description: string;
  @ApiProperty({ description: 'Hours for time lines, units otherwise' }) @IsNumber(money) @Min(0) @Max(1e6) quantity: number;
  @ApiProperty() @IsNumber(money) @Min(0) @Max(1e9) unitPrice: number;
}

class InvoiceFieldsDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Trim() @IsString() @MaxLength(200) clientName?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Trim() @IsString() @MaxLength(200) clientCompany?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Trim() @emptyToNull @IsEmail({}, { message: 'clientEmail must be a valid email address' }) @MaxLength(254) clientEmail?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(1000) clientAddress?: string | null;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsDateOnly() issueDate?: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsDateOnly() dueDate?: string;
  @ApiPropertyOptional({ description: 'Percent 0-100' }) @IsOptionalNotNull() @IsNumber(money) @Min(0) @Max(100) taxRate?: number;
  @ApiPropertyOptional({ description: 'Absolute amount off the subtotal' }) @IsOptionalNotNull() @IsNumber(money) @Min(0) @Max(1e9) discount?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}

export class CreateInvoiceDto extends InvoiceFieldsDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() prospectId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() projectId?: string | null;

  @ApiPropertyOptional({ type: [InvoiceItemDto], description: 'Fixed-price lines' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items?: InvoiceItemDto[];

  @ApiPropertyOptional({ description: 'Bill these unbilled, billable, finished time entries' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  timeEntryIds?: string[];

  @ApiPropertyOptional({ description: 'Bill every unbilled billable entry of the project (or the client\'s projects and tasks)' })
  @IsOptionalNotNull()
  @IsBoolean()
  includeUnbilledTime?: boolean;

  @ApiPropertyOptional({ description: 'With includeUnbilledTime: first local day (inclusive)' }) @IsOptional() @IsDateOnly() from?: string;
  @ApiPropertyOptional({ description: 'With includeUnbilledTime: last local day (inclusive)' }) @IsOptional() @IsDateOnly() to?: string;
}

export class UpdateInvoiceDto extends InvoiceFieldsDto {
  @ApiPropertyOptional({ enum: INVOICE_STATUSES }) @IsOptionalNotNull() @IsIn(INVOICE_STATUSES) status?: InvoiceStatus;
  @ApiPropertyOptional({ description: 'When the payment arrived (with status=paid); defaults to now. A bare date means noon in the user\'s timezone.' })
  @IsOptionalNotNull()
  @IsTimestamp()
  paidAt?: string;

  @ApiPropertyOptional({ type: [InvoiceItemDto], description: 'Draft only: the full new list of lines. Time lines left out release their entries.' })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items?: InvoiceItemDto[];
}

export class InvoiceQueryDto {
  @ApiPropertyOptional({ enum: INVOICE_FILTERS }) @IsOptional() @IsIn(INVOICE_FILTERS) status?: InvoiceFilter;
  @IsOptional() @IsUUID() prospectId?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ description: 'Matches number, client name or company' }) @IsOptional() @IsString() @MaxLength(200) q?: string;
}

export class UnbilledQueryDto {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() prospectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateOnly() to?: string;
  @ApiPropertyOptional({ description: 'Include the individual entries (default true)' }) @IsOptional() @ToBoolean() @IsBoolean() entries?: boolean;
}
