import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsOptionalNotNull, IsTimezone, Trim } from '../common/validation/validators';

const lowerTrim = Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));

export class RegisterDto {
  @ApiProperty() @Trim() @IsString() @Length(1, 120) name: string;
  @ApiProperty() @lowerTrim @IsEmail({}, { message: 'email must be a valid email address' }) @MaxLength(254) email: string;
  @ApiProperty({ minLength: 8 }) @IsString() @Length(8, 128, { message: 'password must be between 8 and 128 characters' }) password: string;
  @ApiPropertyOptional({ example: 'Europe/Berlin' }) @IsOptional() @IsTimezone() timezone?: string;
}

export class LoginDto {
  @ApiProperty() @lowerTrim @IsEmail({}, { message: 'email must be a valid email address' }) @MaxLength(254) email: string;
  @ApiProperty() @IsString() @Length(1, 128) password: string;
}

export class UpdateMeDto {
  @ApiPropertyOptional() @IsOptionalNotNull() @Trim() @IsString() @Length(1, 120) name?: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(100000) hourlyRate?: number;
  @ApiPropertyOptional({ example: 'USD' })
  @IsOptionalNotNull()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
  @ApiPropertyOptional({ example: 'Europe/Berlin' }) @IsOptionalNotNull() @IsTimezone() timezone?: string;
}
