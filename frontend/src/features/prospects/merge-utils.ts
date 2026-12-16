import { MERGE_FIELDS, type MergeField, type Prospect } from '@/types'

/** Empty for merge purposes: a 0 value or probability counts as "not set". */
export const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'number' && v === 0)

/** Fields where both records hold different, non-empty values: the user picks a winner. */
export function mergeConflicts(target: Prospect, source: Prospect): MergeField[] {
  return MERGE_FIELDS.filter((f) => !isEmpty(target[f]) && !isEmpty(source[f]) && String(target[f]).toLowerCase() !== String(source[f]).toLowerCase())
}
