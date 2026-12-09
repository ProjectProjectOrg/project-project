import type { RowProps } from "./Row"

const samePlainData: (a: unknown, b: unknown) => boolean = (a, b) => {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object") return false
  if (a === null || b === null) return false
  if (a instanceof Date || b instanceof Date)
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false
    for (let index = 0; index < a.length; index++)
      if (!samePlainData(a[index], b[index])) return false
    return true
  }
  let keys = 0
  for (const key in a) {
    keys++
    if (!Object.hasOwn(b, key)) return false
    if (!samePlainData(Reflect.get(a, key), Reflect.get(b, key))) return false
  }
  for (const _key in b) keys--
  return keys === 0
}

export const sameRowProps = (previous: RowProps, next: RowProps) => {
  let keys = 0
  for (const key in previous) {
    keys++
    const before: unknown = Reflect.get(previous, key)
    const after: unknown = Reflect.get(next, key)
    if (key === "ticket" ? !samePlainData(before, after) : before !== after)
      return false
  }
  for (const _key in next) keys--
  return keys === 0
}
