import type { DueDate } from "@pp/shared"
import { DatePicker } from "@pp/ui/date-picker"
import { CalendarDays } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { PickerFieldValue } from "@pp/ui/picker-field"

import { addDays, nowDate } from "@/features/sprints/lib/sprintDates"
import { describeDue, type DueTicket } from "@/features/tickets/lib/dueDate"
import { dateLabels } from "@/lib/dateLabels"
import { dateLocale } from "@/lib/dateLocale"
import { dayOfIso, isoDay } from "@/lib/isoDay"
import { useToday } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

type DueProps = Readonly<{
  ticket: DueTicket
  finished: ReadonlySet<string>
}>

export function DueText({ ticket, finished }: DueProps) {
  const due = describeDue(ticket, { today: useToday(), finished })
  if (due === null) return null
  return (
    <span
      title={due.label}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-caption text-muted-foreground",
        due.overdue && "text-state-warning"
      )}
    >
      <CalendarDays
        aria-hidden
        className="size-3 shrink-0"
        strokeWidth={1.75}
      />
      <span className="sr-only">{due.label}</span>
      <span aria-hidden className="tabular-nums">
        {due.date}
      </span>
    </span>
  )
}

export function DueField({
  ticket,
  finished,
  editable,
  onChange
}: DueProps &
  Readonly<{
    editable: boolean
    onChange: (due: DueDate | null) => void
  }>) {
  const due = describeDue(ticket, { today: useToday(), finished })
  const icon = <CalendarDays className="size-3.5" strokeWidth={1.75} />
  if (!editable) {
    return due === null ? null : (
      <span
        className={cn(
          "inline-flex h-7 items-center gap-1.5 px-2.5 text-body",
          due.overdue && "text-state-warning"
        )}
      >
        {icon}
        {due.label}
      </span>
    )
  }
  const today = nowDate()
  return (
    <DatePicker
      mode="single"
      value={ticket.due === null ? undefined : dayOfIso(ticket.due)}
      onChange={(date) => onChange(date === undefined ? null : isoDay(date))}
      locale={dateLocale()}
      labels={dateLabels(
        "single",
        due === null ? undefined : m.tickets_due_clear()
      )}
      quickPicks={[
        { label: m.tickets_history_group_today(), value: today },
        { label: m.sprints_schedule_tomorrow(), value: addDays(today, 1) }
      ]}
      trigger={
        <PickerFieldValue
          empty={due === null}
          tone={due?.overdue ? "warning" : undefined}
          label={due?.label ?? m.tickets_due_empty()}
          icon={icon}
        />
      }
    />
  )
}
