import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { UNICODE_LOWER } from '../../database/sql-functions';
import { likePattern } from './text';

/** `CASE` expression that orders a column by an explicit list of values. */
export function orderCase(column: string, values: readonly string[]): string {
  return `CASE ${column} ${values.map((v, i) => `WHEN '${v.replace(/'/g, "''")}' THEN ${i}`).join(' ')} ELSE ${values.length} END`;
}

/** Adds a case-insensitive "contains" filter across several columns (wildcards in `q` are escaped; any script's letters, not only ASCII). */
export function whereContains<T extends ObjectLiteral>(qb: SelectQueryBuilder<T>, columns: string[], q: string | undefined, param = 'q'): SelectQueryBuilder<T> {
  const term = q?.trim();
  if (!term) return qb;
  const clause = columns.map((c) => `${UNICODE_LOWER}(COALESCE(${c}, '')) LIKE :${param} ESCAPE '\\'`).join(' OR ');
  return qb.andWhere(`(${clause})`, { [param]: likePattern(term) });
}

/** Unique non-null ids. */
export function idsOf<T>(rows: T[], pick: (row: T) => string | null | undefined): string[] {
  return [...new Set(rows.map(pick).filter((v): v is string => !!v))];
}
