export const groupBy = <A, B>(
  values: Iterable<A>,
  key: (value: A) => string,
  select: (value: A) => B
) => {
  const grouped = new Map<string, Array<B>>()
  for (const value of values) {
    const group = grouped.get(key(value))
    if (group) group.push(select(value))
    else grouped.set(key(value), [select(value)])
  }
  return grouped
}

export const omitUndefined = <A extends Readonly<Record<string, unknown>>>(
  value: A
) => {
  const present = { ...value }
  for (const [key, field] of Object.entries(value))
    if (field === undefined) Reflect.deleteProperty(present, key)
  return present
}

export const countBy = (keys: Iterable<string>) => {
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return counts
}

export function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

export function compareNullableStrings(
  left: string | null,
  right: string | null
) {
  if (left === right) return 0
  if (left === null) return -1
  if (right === null) return 1
  return compareStrings(left, right)
}
