import {
  applyListEdit,
  type BulkTicketPatch,
  composeListEdit,
  type ListEdit,
  type Ticket,
  type TicketDetail,
  type TicketFlag,
  type TicketId,
  type TicketLink,
  type TicketLinks,
  type TicketParent,
  type TicketPosition,
  type TicketRank,
  type UpdateTicketInput
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import type * as Types from "effect/Types"

import { flagFor } from "./ticketFlag"

export const parentRef = ({
  id,
  title,
  type
}: Pick<Ticket, "id" | "title" | "type">) => ({
  id,
  title,
  type
})

export type TicketMove = Readonly<{
  to: TicketPosition
  rank: TicketRank | null
}>

export type TicketEdit = Omit<
  UpdateTicketInput,
  "parent" | "flag" | "position"
> &
  Readonly<{
    parent?: TicketParent | null
    flag?: TicketFlag | null
    position?: TicketMove
  }>

export type LinkField = keyof TicketLinks

export type RelationChange =
  | Readonly<{ kind: "link"; field: LinkField; other: TicketId; open: boolean }>
  | Readonly<{ kind: "unlink"; other: TicketId }>
  | Readonly<{ kind: "duplicate" }>

export type TicketPrediction = TicketEdit &
  Readonly<{ relation?: RelationChange }>

const flagInput = (flag: TicketFlag | null) =>
  flag === null
    ? null
    : flag.reason === undefined
      ? {}
      : { reason: flag.reason }

export const toUpdateInput = ({
  parent,
  flag,
  position,
  ...edit
}: TicketEdit) => {
  const input: Types.Mutable<UpdateTicketInput> = edit
  if (parent !== undefined) input.parent = parent?.id ?? null
  if (position !== undefined) input.position = position.to
  if (flag !== undefined) input.flag = flagInput(flag)
  return input
}

const composed = <A>(
  pending: ListEdit<A> | undefined,
  next: ListEdit<A> | undefined
) =>
  pending === undefined || next === undefined
    ? (next ?? pending)
    : composeListEdit(pending, next)

const movedTo = (
  pending: TicketMove | undefined,
  next: TicketMove | undefined
) =>
  next === undefined
    ? pending
    : { ...next, rank: next.rank ?? pending?.rank ?? null }

export const mergeTicketEdit = (pending: TicketEdit, next: TicketEdit) => {
  return {
    ...pending,
    ...next,
    tags: composed(pending.tags, next.tags),
    assignees: composed(pending.assignees, next.assignees),
    position: movedTo(pending.position, next.position)
  }
}

export const toBulkPatch = (edit: TicketEdit) => {
  const {
    title: _title,
    body: _body,
    blockedBy: _blockedBy,
    relatedTo: _relatedTo,
    ...patch
  } = toUpdateInput(edit)
  return patch
}

export const fromBulkPatch = (
  { parent, position: _position, flag, ...rest }: BulkTicketPatch,
  viewerId?: string
) => {
  const edit: Types.Mutable<TicketEdit> = rest
  if (parent === null) edit.parent = null
  if (flag === null) edit.flag = null
  if (flag && viewerId)
    edit.flag = flagFor(
      flag.reason ?? "",
      viewerId,
      DateTime.toDate(DateTime.nowUnsafe())
    )
  return edit
}

const openCount = (links: ReadonlyArray<TicketLink>) =>
  links.filter((link) => link.open).length

const relink = (
  ticket: Ticket,
  update: (
    field: LinkField,
    links: ReadonlyArray<TicketLink>
  ) => ReadonlyArray<TicketLink>
) => {
  const links = ticket.links
  if (links === undefined) return ticket
  const next = {
    blockedBy: update("blockedBy", links.blockedBy),
    blocking: update("blocking", links.blocking),
    related: update("related", links.related)
  } satisfies TicketLinks
  const shift = (field: LinkField, count: number | undefined) =>
    (count ?? 0) + openCount(next[field]) - openCount(links[field])
  return {
    ...ticket,
    links: next,
    openBlockerCount: shift("blockedBy", ticket.openBlockerCount),
    openBlockingCount: shift("blocking", ticket.openBlockingCount),
    relatedCount: shift("related", ticket.relatedCount)
  }
}

const applyRelation = (ticket: Ticket, change: RelationChange) => {
  switch (change.kind) {
    case "duplicate":
      return { ...ticket, duplicateCount: (ticket.duplicateCount ?? 0) + 1 }
    case "link":
      return relink(ticket, (field, links) =>
        field !== change.field || links.some((link) => link.id === change.other)
          ? links
          : [...links, { id: change.other, open: change.open }]
      )
    case "unlink":
      return relink(ticket, (_field, links) =>
        links.filter((link) => link.id !== change.other)
      )
    default:
      return change satisfies never
  }
}

/** Apply a server patch to a list row. Fields absent from the patch are kept. */
export function applyTicketPatch(ticket: Ticket, patch: TicketPrediction) {
  if (patch.relation !== undefined) return applyRelation(ticket, patch.relation)
  return {
    ...ticket,
    title: patch.title ?? ticket.title,
    status: patch.status ?? ticket.status,
    type: patch.type === undefined ? ticket.type : patch.type,
    priority: patch.priority ?? ticket.priority,
    rank: patch.position?.rank ?? ticket.rank,
    estimate: patch.estimate !== undefined ? patch.estimate : ticket.estimate,
    due: patch.due !== undefined ? patch.due : ticket.due,
    tags:
      patch.tags === undefined
        ? ticket.tags
        : applyListEdit(ticket.tags, patch.tags),
    assignees:
      patch.assignees === undefined
        ? ticket.assignees
        : applyListEdit(ticket.assignees, patch.assignees),
    parent: patch.parent === undefined ? ticket.parent : patch.parent,
    flag: patch.flag === undefined ? ticket.flag : patch.flag
  }
}

/** Same, for the detail view, which also owns `body`. */
export function applyTicketDetailPatch(
  ticket: TicketDetail,
  patch: TicketEdit
) {
  return {
    ...ticket,
    ...applyTicketPatch(ticket, patch),
    body: patch.body ?? ticket.body
  }
}
