export type RowRange = Readonly<{ start: number; end: number }>

export const noRows: RowRange = { start: 0, end: 0 }

const BATCH = 8

export function visibleRows({
  top,
  height,
  before,
  after,
  stride,
  count
}: Readonly<{
  top: number
  height: number
  before: number
  after: number
  stride: number
  count: number
}>) {
  const from = Math.floor((top - before) / stride / BATCH) * BATCH
  const to = Math.ceil((top + height + after) / stride / BATCH) * BATCH
  const start = Math.max(0, Math.min(from, count))
  const end = Math.max(start, Math.min(to, count))
  return start === end ? noRows : ({ start, end } satisfies RowRange)
}

export const covers = (outer: RowRange, inner: RowRange) =>
  outer.start <= inner.start && outer.end >= inner.end
