import { RegistryContext } from "@effect/atom-react"
import {
  hasSubTickets,
  TicketStatus,
  type Ticket,
  type TicketId
} from "@pp/shared"
import { use, useEffect, useMemo, useState } from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { BacklogValue } from "@/features/tickets/atoms/backlog"
import {
  fillTicketChildren,
  hasAllChildrenInMemory
} from "@/features/tickets/atoms/ticketContentFill"
import { useSubTicketsExpanded } from "@/features/tickets/hooks/useSubTicketsExpanded"

const parentIdsOf = (tickets: ReadonlyArray<Ticket>) => {
  const parents = new Set<TicketId>()
  for (const ticket of tickets) {
    if (hasSubTickets(ticket)) parents.add(ticket.id)
  }
  return [...parents]
}

function useSettledParents(
  enabled: boolean,
  hasSnapshot: boolean,
  parents: ReadonlyArray<TicketId>,
  settles: "per-project" | "per-parents"
) {
  const registry = use(RegistryContext)
  const { orgSlug, slug } = useProjectRoute()
  const settleKey =
    settles === "per-project"
      ? `${orgSlug}/${slug}`
      : `${orgSlug}/${slug}:${parents.join(",")}`
  const [settledKey, setSettledKey] = useState<string | null>(null)
  const readyInMemory =
    enabled &&
    hasSnapshot &&
    (parents.length === 0 ||
      hasAllChildrenInMemory(registry, { orgSlug, slug }, parents))
  if (readyInMemory && settledKey !== settleKey) setSettledKey(settleKey)

  useEffect(() => {
    if (!enabled || !hasSnapshot || parents.length === 0) return undefined
    let active = true
    const pending = fillTicketChildren(registry, { orgSlug, slug }, parents)
    if (pending === null) return undefined
    void pending.then(() => {
      if (active) setSettledKey(settleKey)
    })
    return () => {
      active = false
    }
  }, [enabled, hasSnapshot, parents, registry, orgSlug, slug, settleKey])

  return !enabled || settledKey === settleKey || readyInMemory
}

export function useSubTicketsSettled(
  snapshot: BacklogValue | null,
  statuses: ReadonlyArray<TicketStatus> | undefined,
  board: boolean
) {
  const [expandedByDefault] = useSubTicketsExpanded()
  const enabled = board && expandedByDefault
  const parents = useMemo(() => {
    if (!enabled || snapshot === null) return []
    const allowed = new Set(statuses)
    const tickets = Object.entries(snapshot.sections).flatMap(([key, page]) =>
      allowed.size > 0 && !allowed.has(TicketStatus.make(key))
        ? []
        : page.items.map((row) => row.ticket)
    )
    return parentIdsOf(tickets)
  }, [enabled, snapshot, statuses])
  return useSettledParents(enabled, snapshot !== null, parents, "per-parents")
}

export function useBoardSubTicketsSettled(
  tickets: ReadonlyArray<Ticket> | null
) {
  const [expandedByDefault] = useSubTicketsExpanded()
  const parents = useMemo(
    () => (expandedByDefault && tickets !== null ? parentIdsOf(tickets) : []),
    [expandedByDefault, tickets]
  )
  return useSettledParents(
    expandedByDefault,
    tickets !== null,
    parents,
    "per-project"
  )
}
