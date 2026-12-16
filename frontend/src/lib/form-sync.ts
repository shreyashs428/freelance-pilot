/**
 * Brings a form up to date with a newer server record without losing what the user is typing:
 * a field the user has not changed (it still equals the old record's value) takes the new value,
 * a field they have edited keeps their edit.
 */
export function rebaseForm<F extends object>(form: F, prevBase: F, nextBase: F): F {
  const out = { ...form }
  for (const k of Object.keys(nextBase) as (keyof F)[]) {
    if (form[k] === prevBase[k]) out[k] = nextBase[k]
  }
  return out
}
