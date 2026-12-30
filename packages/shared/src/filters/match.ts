import * as DateTime from "effect/DateTime"

import { assigneeCountsAs } from "../agents/Agent"
import type { UserId } from "../auth/User"
import type { Estimate, EstimationMode } from "../estimates/Estimate"
import { matchesEstimateFilter } from "../estimates/estimates"
import { NO_TYPE_FILTER } from "../library/LibraryKey"
import type { StatusPhaseOf } from "../statuses/phase"
import type { PullRequestState, TicketStatus } from "../tickets/Ticket"
import type { DueFilterValue, TicketFilter, TicketListQuery } from "./Ticket"

export const foldForSearch = (text: string) =>
  Array.from(text, (letter) => (letter === "İ" ? "i" : letter.toLowerCase()))
    .join("")
    .replaceAll("ς", "σ")

export type MatchableTicket = Readonly<{
  id: string
  title: string
  status: TicketStatus
  type: string | null
  tags: ReadonlyArray<string>
  branch: string | null
  pr: number | null
  prState?: PullRequestState | null
  assignees: ReadonlyArray<string>
  estimate: Estimate | null
  due: string | null
  parent?: Readonly<{ id: string }> | null
  openBlockerCount?: number
  flag?: Readonly<{ at: Date }> | null
  archivedAt: Date | null
  updatedAt: Date
}>

export type TicketViewer = Readonly<{
  id: UserId | undefined
  estimation: EstimationMode
  phaseOf: StatusPhaseOf
  today: string
}>

const mondayOf = (today: string, weeksLater: number) =>
  DateTime.makeUnsafe(today).pipe(
    DateTime.startOf("week", { weekStartsOn: 1 }),
    DateTime.add({ weeks: weeksLater }),
    DateTime.formatIsoDateUtc
  )

const matchesDueValue = (
  ticket: MatchableTicket,
  value: DueFilterValue,
  { phaseOf, today }: TicketViewer
) => {
  if (value === "none") return ticket.due === null
  if (ticket.due === null) return false
  switch (value) {
    case "any":
      return true
    case "overdue":
      return (
        ticket.due < today &&
        ticket.archivedAt === null &&
        phaseOf(ticket.status) !== "finished"
      )
    case "this_week":
      return ticket.due >= mondayOf(today, 0) && ticket.due < mondayOf(today, 1)
    case "next_week":
      return ticket.due >= mondayOf(today, 1) && ticket.due < mondayOf(today, 2)
    default:
      return value satisfies never
  }
}

export const matchesTicketFilter = (
  ticket: MatchableTicket,
  filter: TicketFilter,
  viewer: TicketViewer
) => {
  if (filter.status !== undefined) {
    if (filter.status.length === 0) return false
    if (!filter.status.includes(ticket.status)) return false
  }

  if (
    filter.blocked !== undefined &&
    (ticket.openBlockerCount ?? 0) > 0 !== filter.blocked
  ) {
    return false
  }

  if (
    filter.flagged !== undefined &&
    ((ticket.flag ?? null) !== null) !== filter.flagged
  ) {
    return false
  }

  if (filter.type !== undefined) {
    if (filter.type.length === 0) return false
    const wanted: ReadonlyArray<string> = filter.type
    if (!wanted.includes(ticket.type ?? NO_TYPE_FILTER)) return false
  }

  if (filter.excludeType !== undefined) {
    const unwanted: ReadonlyArray<string> = filter.excludeType
    if (unwanted.includes(ticket.type ?? NO_TYPE_FILTER)) return false
  }

  if (filter.assignee !== undefined) {
    if (filter.assignee.length === 0) return false
    const wantsUnassigned = filter.assignee.includes("unassigned")
    const isUnassigned = ticket.assignees.length === 0
    const hasWantedAssignee = ticket.assignees.some((ticketAssignee) =>
      filter.assignee?.some((wantedAssignee) =>
        wantedAssignee === "mine"
          ? viewer.id !== undefined &&
            assigneeCountsAs(ticketAssignee, viewer.id)
          : assigneeCountsAs(ticketAssignee, wantedAssignee)
      )
    )
    if (!(wantsUnassigned && isUnassigned) && !hasWantedAssignee) return false
  }

  if (filter.tags !== undefined) {
    if (filter.tags.length === 0) return false
    if (!filter.tags.some((t) => ticket.tags.includes(t))) return false
  }

  if (filter.hasBranch !== undefined) {
    if (filter.hasBranch && ticket.branch === null) return false
    if (!filter.hasBranch && ticket.branch !== null) return false
  }

  if (filter.hasPr !== undefined) {
    if (filter.hasPr && ticket.pr === null) return false
    if (!filter.hasPr && ticket.pr !== null) return false
  }

  if (filter.estimate !== undefined) {
    if (filter.estimate.length === 0) return false
    if (
      !matchesEstimateFilter(
        ticket.estimate,
        filter.estimate,
        viewer.estimation
      )
    )
      return false
  }

  if (
    filter.due !== undefined &&
    !filter.due.some((value) => matchesDueValue(ticket, value, viewer))
  ) {
    return false
  }

  if (filter.parent !== undefined) {
    const parent = ticket.parent?.id ?? null
    if (
      !filter.parent.some((wanted) =>
        wanted === "none" ? parent === null : wanted === parent
      )
    )
      return false
  }

  if (filter.updatedAfter !== undefined) {
    if (ticket.updatedAt.getTime() <= filter.updatedAfter.getTime())
      return false
  }

  return true
}

export const matchesTicketId = (id: string, needle: string) => {
  const folded = foldForSearch(id)
  return folded.startsWith(needle) || folded.includes(`-${needle}`)
}

export const matchesTicketQuery = (
  ticket: MatchableTicket,
  query: TicketFilter & Pick<TicketListQuery, "q">,
  viewer: TicketViewer
) => {
  const showArchived = query.archived === true
  if ((ticket.archivedAt !== null) !== showArchived) return false

  if (!matchesTicketFilter(ticket, query, viewer)) return false

  if (query.q !== undefined) {
    const needle = foldForSearch(query.q.trim())
    if (needle.length > 0) {
      if (
        !foldForSearch(ticket.title).includes(needle) &&
        !matchesTicketId(ticket.id, needle)
      ) {
        return false
      }
    }
  }

  return true
}
