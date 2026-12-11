import { generateKeyBetween } from "fractional-indexing"

export const compareCodePoints = (a: string, b: string) => {
  let leftIndex = 0
  let rightIndex = 0
  while (leftIndex < a.length && rightIndex < b.length) {
    const leftCodePoint = a.codePointAt(leftIndex)!
    const rightCodePoint = b.codePointAt(rightIndex)!
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1
    }
    leftIndex += leftCodePoint > 0xffff ? 2 : 1
    rightIndex += rightCodePoint > 0xffff ? 2 : 1
  }
  return leftIndex === a.length && rightIndex === b.length
    ? 0
    : leftIndex === a.length
      ? -1
      : 1
}

const withoutKey = (keys: ReadonlyArray<string>, key: string) =>
  keys.filter((each) => each !== key)

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index])

export const movedItem = <T extends Readonly<{ orderKey: string }>>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
  order: ReadonlyArray<string>
) => {
  const byKey = new Map(items.map((item) => [keyOf(item), item] as const))
  const before = items.map(keyOf)
  const after = order.filter((key) => byKey.has(key))
  if (after.length !== before.length || sameKeys(before, after)) return null
  const moved = before.find(
    (key) =>
      before.indexOf(key) !== after.indexOf(key) &&
      sameKeys(withoutKey(before, key), withoutKey(after, key))
  )
  const item = moved === undefined ? undefined : byKey.get(moved)
  if (moved === undefined || item === undefined) return null
  const at = after.indexOf(moved)
  const previous = byKey.get(after[at - 1] ?? "")
  const next = byKey.get(after[at + 1] ?? "")
  return {
    item,
    orderKey: generateKeyBetween(
      previous?.orderKey ?? null,
      next?.orderKey ?? null
    )
  }
}
