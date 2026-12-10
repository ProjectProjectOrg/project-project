import type {
  TicketDescriptionHistory,
  TicketDescriptionRevisionContent
} from "@pp/shared"

import { actorName } from "./actor"

export const presentDescriptionHistory = (
  history: typeof TicketDescriptionHistory.Encoded
) => ({
  items: history.items.map((revision) => ({
    id: revision.id,
    at: revision.occurredAt,
    by: actorName(revision.actor),
    available: revision.available
  }))
})

export const presentDescriptionRevision = (
  revision: typeof TicketDescriptionRevisionContent.Encoded
) => ({
  id: revision.id,
  at: revision.occurredAt,
  by: actorName(revision.actor),
  before: revision.fromBody,
  after: revision.toBody
})
