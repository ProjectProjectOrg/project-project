import type { DueDate, DueFilterValue, Ticket } from "@pp/shared"
import * as DateTime from "effect/DateTime"

import { shortDateFormatter } from "@/features/sprints/lib/sprintDates"
import { dateLocale } from "@/lib/dateLocale"
import { dayOfIso } from "@/lib/isoDay"
import { perLocale } from "@/lib/perLocale"
import { m } from "@/paraglide/messages"

export type DueTicket = Pick<Ticket, "due" | "status" | "archivedAt">

export const DUE_FILTER_LABELS = {
  overdue: m.tickets_filters_due_overdue,
  this_week: m.tickets_filters_due_this_week,
  next_week: m.tickets_filters_due_next_week,
  any: m.tickets_filters_due_any,
  none: m.tickets_due_empty
} satisfies Readonly<Record<DueFilterValue, () => string>>

const withYear = perLocale(Intl.DateTimeFormat, {
  day: "numeric",
  month: "short",
  year: "numeric"
})

const localDate = (due: DueDate) =>
  dayOfIso(due) ?? DateTime.toDate(DateTime.makeUnsafe(due))

export const formatDueInFull = (due: DueDate) =>
  withYear(dateLocale()).format(localDate(due))

const yearOf = (day: string) => day.slice(0, 4)

export const formatDue = (due: DueDate, today: string) =>
  yearOf(due) === yearOf(today)
    ? shortDateFormatter().format(localDate(due))
    : formatDueInFull(due)

export const describeDue = (
  { due, status, archivedAt }: DueTicket,
  {
    today,
    finished
  }: Readonly<{ today: string; finished: ReadonlySet<string> }>
) => {
  if (due === null) return null
  const date = formatDue(due, today)
  const overdue = due < today && archivedAt === null && !finished.has(status)
  return {
    date,
    overdue,
    label: overdue ? m.tickets_due_overdue({ date }) : m.tickets_due({ date })
  }
}
