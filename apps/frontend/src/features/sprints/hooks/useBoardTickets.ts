import { useAtomValue } from "@effect/atom-react"
import { matchesTicketQuery } from "@pp/shared"
import type { Ticket, TicketListQuery } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import { useMemo } from "react"

import { projectRequest } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { ticketViewer } from "@/features/tickets/atoms/ticketViewer"
import { withoutNestedChildren } from "@/features/tickets/lib/nestedRows"

import { boardStatusesFor } from "../lib/boardUtils"

export function useBoardTickets(
  orgSlug: string,
  slug: string,
  tickets: ReadonlyArray<Ticket>,
  query: TicketListQuery
) {
  const statusReq = statusesRequest(orgSlug, slug)
  const statusesResult = useAtomValue(statusesFor(statusReq))
  const viewer = useAtomValue(ticketViewer(projectRequest(orgSlug, slug)))

  const boardQuery = useMemo(() => {
    const {
      archived: _archived,
      cursor: _cursor,
      sort: _sort,
      status: _status,
      ...filter
    } = query
    return filter
  }, [query])

  const matchingTickets = useMemo(
    () =>
      tickets.filter((ticket) =>
        matchesTicketQuery(ticket, boardQuery, viewer)
      ),
    [tickets, boardQuery, viewer]
  )

  const statusSlugs = useMemo(
    () =>
      boardStatusesFor(
        Result.isSuccess(statusesResult) ? statusesResult.value : []
      ),
    [statusesResult]
  )

  const counts = useMemo(() => {
    const byStatus = new Map(statusSlugs.map((status) => [status, 0]))
    for (const { status } of matchingTickets) {
      const count = byStatus.get(status)
      if (count !== undefined) byStatus.set(status, count + 1)
    }
    return { all: matchingTickets.length, ...Object.fromEntries(byStatus) }
  }, [matchingTickets, statusSlugs])

  const visibleTickets = useMemo(
    () => withoutNestedChildren(matchingTickets),
    [matchingTickets]
  )

  return { matchingTickets, visibleTickets, counts }
}
