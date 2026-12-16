/** The part of a better-sqlite3 connection used to set it up. */
export interface SqliteHandle {
  pragma(sql: string): unknown;
  function(name: string, options: { deterministic?: boolean }, fn: (value: unknown) => unknown): unknown;
}

/**
 * SQL function names registered on every connection. SQLite's own `LOWER()` (and `LIKE`'s case
 * folding) only know ASCII, so "Émilie" never matched a search for "Émilie" once the term was
 * lower-cased; `UNICODE_LOWER` lower-cases like JavaScript does.
 */
export const UNICODE_LOWER = 'fp_lower';

/** JavaScript's `toLowerCase()` for SQL values (NULL stays NULL). */
export function unicodeLower(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value).toLowerCase();
}

export function registerSqlFunctions(db: SqliteHandle): void {
  db.function(UNICODE_LOWER, { deterministic: true }, unicodeLower);
}
