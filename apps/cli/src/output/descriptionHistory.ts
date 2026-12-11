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

export const formatDescriptionRevision = (
  revision: typeof TicketDescriptionRevisionContent.Encoded
) =>
  [
    `id:  ${revision.id}`,
    `at:  ${revision.occurredAt}`,
    `by:  ${actorName(revision.actor)}`,
    `\nbefore:\n${revision.fromBody}`,
    `\nafter:\n${revision.toBody}`
  ].join("\n")
