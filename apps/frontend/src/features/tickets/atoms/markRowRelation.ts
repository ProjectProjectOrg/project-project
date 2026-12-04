import {
  finishedStatusSlugs,
  type BulkDeleteTicketsInput,
  type LinkedTicket,
  type Ticket,
  type TicketId
} from "@pp/shared"
import type * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import type { AtomRegistry } from "effect/reactivity/AtomRegistry"

import { Keys, projectScope } from "@/api/keys"
import {
  fireMutation,
  keepPredicted,
  viewMutation,
  type OptimisticView
} from "@/api/viewMutation"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"

import type { AddRelation } from "../lib/relationGroups"
import type { LinkField, TicketPrediction } from "../lib/ticketPatch"
import type { BulkTicketsRequest } from "./bulkTickets"
import { removeFromView, type TicketRemoval } from "./removeTickets"

type RowRelation = AddRelation & Readonly<{ source: LinkedTicket }>
export type MarkRowRelation = (
  registry: AtomRegistry,
  relation: RowRelation
) => Promise<Exit.Exit<unknown, unknown>>

type Patch<V> = (value: V, id: TicketId, change: TicketPrediction) => V

// The link each side of a mark gains: the source's, then the target's.
const sides = {
  blockedBy: ["blockedBy", "blocking"],
  blocking: ["blocking", "blockedBy"],
  related: ["related", "related"]
} as const satisfies Record<
  AddRelation["kind"],
  readonly [LinkField, LinkField]
>

const NONE_CLOSED: ReadonlySet<string> = new Set()

// The project's finished statuses, or null while they are not loaded.
// Reading never starts a request.
const finishedStatuses = (registry: AtomRegistry, path: BulkTicketsRequest) => {
  const statuses = statusesFor(statusesRequest(path.orgSlug, path.slug))
  if (!registry.getNodes().has(statuses)) return null
  const result = registry.get(statuses)
  return Result.isSuccess(result) ? finishedStatusSlugs(result.value) : null
}

const markRelationInView = <V, E>(
  view: OptimisticView<V, E>,
  path: BulkTicketsRequest,
  patch: Patch<V>
) =>
  ((registry, relation) => {
    // Related tickets count in any status; blockers only while open, which
    // the list cannot tell before the statuses load.
    const closed =
      relation.kind === "related"
        ? NONE_CLOSED
        : finishedStatuses(registry, path)
    const scope = projectScope(path.orgSlug, path.slug)
    const mutation = viewMutation(view, {
      name: "markRowRelation",
      predict: (value, { kind, source, target }: RowRelation) => {
        if (closed === null) return value
        const open = (other: LinkedTicket) =>
          other.archivedAt === null && !closed.has(other.status)
        const [forward, inverse] = sides[kind]
        const linked = patch(value, source.id, {
          relation: {
            kind: "link",
            field: forward,
            other: target.id,
            open: open(target)
          }
        })
        return patch(linked, target.id, {
          relation: {
            kind: "link",
            field: inverse,
            other: source.id,
            open: open(source)
          }
        })
      },
      call: (client, { kind, source, target }) =>
        client.tickets.mark({
          params: { ...path, id: source.id },
          payload: { kind, target: target.id }
        }),
      confirm: keepPredicted,
      publish: (_, { source, target }) => [
        ...Keys.ticketChanged(scope, source.id),
        Keys.ticket(scope, target.id)
      ]
    })
    const unmount = registry.mount(view)
    return fireMutation(registry, mutation, relation)
      .then(Result.toExit)
      .finally(unmount)
  }) satisfies MarkRowRelation

// A removed ticket stops counting for every row linked to it.
const unlinkRemoved = <V>(
  value: V,
  removed: ReadonlyArray<TicketId>,
  tickets: ReadonlyArray<Ticket>,
  patch: Patch<V>
) => {
  const gone = new Set(removed)
  return tickets
    .filter(
      (ticket) =>
        !gone.has(ticket.id) &&
        Object.values(ticket.links ?? {}).some((links) =>
          links.some((link) => gone.has(link.id))
        )
    )
    .reduce(
      (next, ticket) =>
        removed.reduce(
          (row, other) =>
            patch(row, ticket.id, { relation: { kind: "unlink", other } }),
          next
        ),
      value
    )
}

export const ticketRowActions = <V, E>(
  view: OptimisticView<V, E>,
  path: BulkTicketsRequest,
  {
    patch,
    drop,
    tickets,
    archived = false
  }: Readonly<{
    patch: Patch<V>
    drop: (value: V, input: BulkDeleteTicketsInput) => V
    tickets: (value: V) => ReadonlyArray<Ticket>
    archived?: boolean
  }>
) => ({
  mark: markRelationInView(view, path, patch),
  remove: removeFromView(view, path, (value, input: TicketRemoval) => {
    const kept =
      input.kind === "archive" && archived ? value : drop(value, input)
    if (input.kind === "unarchive") return kept
    const next = unlinkRemoved(kept, input.tickets, tickets(value), patch)
    return input.kind === "archive" && input.duplicateOf !== undefined
      ? patch(next, input.duplicateOf, { relation: { kind: "duplicate" } })
      : next
  })
})
