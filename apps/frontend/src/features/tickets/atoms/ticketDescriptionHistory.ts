import type { TicketId } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { Keys, projectScope } from "@/api/keys"
import { query } from "@/api/query"

export const descriptionHistoryRequest = (
  orgSlug: string,
  slug: string,
  id: TicketId
) =>
  ({
    _view: "descriptionHistory",
    params: { orgSlug, slug, id }
  }) as const

export type DescriptionHistoryRequest = ReturnType<
  typeof descriptionHistoryRequest
>

export const descriptionRevisionRequest = (
  history: DescriptionHistoryRequest,
  revisionId: string
) =>
  ({
    _view: "descriptionRevision",
    params: { ...history.params, revisionId }
  }) as const

export type DescriptionRevisionRequest = ReturnType<
  typeof descriptionRevisionRequest
>

const historyQuery = (req: DescriptionHistoryRequest) => {
  const scope = projectScope(req.params.orgSlug, req.params.slug)
  return query("tickets", "descriptionHistory", {
    params: req.params,
    reactivityKeys: [
      Keys.ticket(scope, req.params.id),
      Keys.projectResync(scope)
    ]
  })
}

const revisionQuery = (req: DescriptionRevisionRequest) => {
  const scope = projectScope(req.params.orgSlug, req.params.slug)
  return query("tickets", "descriptionRevision", {
    params: req.params,
    reactivityKeys: [
      Keys.ticket(scope, req.params.id),
      Keys.projectResync(scope)
    ]
  })
}

export const ticketDescriptionHistory = Atom.family(
  (req: DescriptionHistoryRequest) => Atom.optimistic(historyQuery(req))
)

export const ticketDescriptionRevision = Atom.family(
  (req: DescriptionRevisionRequest) => Atom.optimistic(revisionQuery(req))
)
