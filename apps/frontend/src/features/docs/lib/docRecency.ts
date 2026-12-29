import type { DocSummary } from "@pp/shared"
import * as DateTime from "effect/DateTime"

const RECENCIES = ["today", "yesterday", "thisWeek", "earlier"] as const

export type Recency = (typeof RECENCIES)[number]

const newestFirst = (a: DocSummary, b: DocSummary) =>
  (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0) ||
  a.title.localeCompare(b.title)

export const recentGroups = (
  docs: ReadonlyArray<DocSummary>,
  now: number,
  timeZone: DateTime.TimeZone = DateTime.zoneMakeLocal()
) => {
  const today = DateTime.startOf(
    DateTime.makeZonedUnsafe(now, { timeZone }),
    "day"
  )
  const daysAgo = (days: number) =>
    DateTime.toEpochMillis(DateTime.subtract(today, { days }))
  const recency = ({ updatedAt }: DocSummary) => {
    const at = updatedAt?.getTime()
    if (at === undefined) return "earlier"
    if (at >= daysAgo(0)) return "today"
    if (at >= daysAgo(1)) return "yesterday"
    return at >= daysAgo(6) ? "thisWeek" : "earlier"
  }
  const groups = Map.groupBy(docs.toSorted(newestFirst), recency)
  return RECENCIES.flatMap((key) => {
    const found = groups.get(key)
    return found === undefined ? [] : [{ key, docs: found }]
  })
}
