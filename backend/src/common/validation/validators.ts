import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Length,
  registerDecorator,
  ValidateIf,
  ValidationOptions,
} from 'class-validator';
import { isDateString, isTimestampString, isValidTimezone } from '../utils/time';
import { MAX_TAGS, parseBoolean } from '../utils/text';

/** Optional, but when present must not be null (for non-nullable columns in PATCH bodies). */
export function IsOptionalNotNull(): PropertyDecorator {
  return ValidateIf((_o: unknown, v: unknown) => v !== undefined);
}

/** A real calendar date `YYYY-MM-DD`. */
export function IsDateOnly(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) =>
    registerDecorator({
      name: 'isDateOnly',
      target: target.constructor,
      propertyName: String(propertyName),
      options: { message: `${String(propertyName)} must be a date in YYYY-MM-DD format`, ...options },
      validator: { validate: (v: unknown) => isDateString(v) },
    });
}

/**
 * A timestamp the services can read: `YYYY-MM-DD`, `YYYY-MM-DDTHH:mm[:ss[.fff]]` with an optional
 * `Z` / offset. Values without an offset are read in the user's timezone (see `parseUserTimestamp`).
 */
export function IsTimestamp(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) =>
    registerDecorator({
      name: 'isTimestamp',
      target: target.constructor,
      propertyName: String(propertyName),
      options: { message: `${String(propertyName)} must be an ISO-8601 timestamp (YYYY-MM-DDTHH:mm[:ss][Z|±HH:mm]) or a YYYY-MM-DD date`, ...options },
      validator: { validate: (v: unknown) => isTimestampString(v) },
    });
}

/** An IANA timezone such as `Europe/Berlin`. */
export function IsTimezone(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) =>
    registerDecorator({
      name: 'isTimezone',
      target: target.constructor,
      propertyName: String(propertyName),
      options: { message: `${String(propertyName)} must be a valid IANA timezone (e.g. Europe/Berlin)`, ...options },
      validator: { validate: (v: unknown) => isValidTimezone(v) },
    });
}

/** Query-string boolean (`true`/`false`/`1`/`0`). */
export function ToBoolean(): PropertyDecorator {
  return Transform(({ value }) => parseBoolean(value));
}

/** Trims strings (leaves other values alone). */
export function Trim(): PropertyDecorator {
  return Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
}

/** Up to 20 tags of 1–40 characters. */
export function IsTags(): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    IsArray(),
    ArrayMaxSize(MAX_TAGS),
    IsString({ each: true }),
    Length(1, 40, { each: true }),
    Transform(({ value }) => (Array.isArray(value) ? value.map((t) => (typeof t === 'string' ? t.trim() : t)) : value)),
  );
}
