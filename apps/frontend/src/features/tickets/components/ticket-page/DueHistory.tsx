import {
  summarizeDueHistory,
  type DueChange,
  type Member,
  type TicketDetail
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@pp/ui/popover"

import { TimelineTime } from "@/features/tickets/components/TimelineTime"
import { formatDue } from "@/features/tickets/lib/dueDate"
import { useToday } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DueHistory({
  history,
  members
}: Readonly<{
  history: TicketDetail["dueHistory"]
  members: ReadonlyArray<Member>
}>) {
  const today = useToday()
  const summary = summarizeDueHistory(history ?? [])
  if (summary === null) return null
  const day = (due: DueChange["to"]) =>
    due === null ? m.tickets_due_empty() : formatDue(due, today)
  const nameOf = (id: string) => {
    const member = members.find((candidate) => candidate.id === id)
    return member?.name || member?.email || m.tickets_activity_actor_unknown()
  }
  const first = day(summary.first)
  return (
    <Popover>
      <PopoverTrigger
        nativeButton={false}
        render={<Button render={<span />} variant="ghost" tone="muted" />}
      >
        {summary.moves === 0
          ? m.tickets_due_history_first({ date: first })
          : m.tickets_due_history_moved({ count: summary.moves, date: first })}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72"
        aria-label={m.tickets_due_history_title()}
      >
        <ol className="flex max-h-80 flex-col gap-3 overflow-y-auto">
          {summary.changes.toReversed().map((change) => (
            <li
              key={change.at.getTime()}
              className="flex min-w-0 flex-col gap-0.5"
            >
              <span className="text-body tabular-nums">
                {m.tickets_due_history_change({
                  from: day(change.from),
                  to: day(change.to)
                })}
              </span>
              {change.reason !== undefined && (
                <span className="text-body wrap-anywhere">{change.reason}</span>
              )}
              <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
                <span className="truncate">{nameOf(change.by)}</span>
                <span aria-hidden>·</span>
                <TimelineTime at={change.at} className="shrink-0" />
              </span>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  )
}
