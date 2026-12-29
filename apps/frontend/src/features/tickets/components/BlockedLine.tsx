import type { LinkedTicket, ProjectStatus } from "@pp/shared"
import { OctagonMinus } from "@pp/ui/icons"

import { StatusIcon } from "@/features/tickets/components/ticket-marks/TicketStatusIcon"
import { m } from "@/paraglide/messages"

export function BlockedLine({
  blockers,
  statuses
}: {
  blockers: ReadonlyArray<LinkedTicket>
  statuses: ReadonlyArray<ProjectStatus>
}) {
  const [first] = blockers
  if (first === undefined) return null
  return (
    <div className="flex min-w-0 items-center gap-1.5 rounded-md bg-hover px-2 py-1.5 text-caption">
      <OctagonMinus
        className="size-3.5 shrink-0 text-state-warning"
        strokeWidth={1.75}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
        <span className="shrink-0 text-muted-foreground">
          {m.tickets_hover_blocked_by()}
        </span>
        <span className="shrink-0 text-foreground tabular-nums">
          {first.id}
        </span>
        <span className="min-w-0 flex-1 truncate">{first.title}</span>
      </span>
      {blockers.length > 1 ? (
        <span className="shrink-0 text-muted-foreground">
          {m.tickets_hover_blocked_more({ count: blockers.length - 1 })}
        </span>
      ) : (
        <StatusIcon status={first.status} statuses={statuses} />
      )}
    </div>
  )
}
