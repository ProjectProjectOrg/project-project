import type { DocSummary } from "@pp/shared"
import * as DateTime from "effect/DateTime"

const RECENCIES = ["today", "yesterday", "thisWeek", "earlier"] as const

export type Recency = (typeof RECENCIES)[number]

const newestFirst = (a: DocSummary, b: DocSummary) =>
  (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0) ||
  a.title.localeCompare(b.title)

export const calendarDays = (
  now: number,
  timeZone: DateTime.TimeZone = DateTime.zoneMakeLocal()
) => {
  const today = DateTime.startOf(
    DateTime.makeZonedUnsafe(now, { timeZone }),
    "day"
  )
  return {
    startOf: (daysAgo: number) =>
      DateTime.toEpochMillis(DateTime.subtract(today, { days: daysAgo }))
  }
}

export const recentGroups = (
  docs: ReadonlyArray<DocSummary>,
  now: number,
  timeZone?: DateTime.TimeZone
) => {
  const days = calendarDays(now, timeZone)
  const recency = ({ updatedAt }: DocSummary) => {
    const at = updatedAt?.getTime()
    if (at === undefined) return "earlier"
    if (at >= days.startOf(0)) return "today"
    if (at >= days.startOf(1)) return "yesterday"
    return at >= days.startOf(6) ? "thisWeek" : "earlier"
  }
  const groups = Map.groupBy(docs.toSorted(newestFirst), recency)
  return RECENCIES.flatMap((key) => {
    const found = groups.get(key)
    return found === undefined ? [] : [{ key, docs: found }]
  })
}
