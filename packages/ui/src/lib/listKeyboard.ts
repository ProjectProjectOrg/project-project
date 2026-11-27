export const stepItem = <Key extends string>(
  sections: ReadonlyArray<ReadonlyArray<Key>>,
  current: string | null,
  step: 1 | -1
) => {
  const ids = sections.flat()
  const index = ids.findIndex((id) => id === current)
  if (index < 0) return ids[0] ?? null
  return ids[Math.min(Math.max(index + step, 0), ids.length - 1)] ?? null
}
