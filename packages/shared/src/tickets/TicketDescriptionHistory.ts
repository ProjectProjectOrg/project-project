import * as Schema from "effect/Schema"

import { TicketActivityActor } from "./TicketActivity"

export const ContentHash = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
  Schema.brand("ContentHash")
)
export type ContentHash = typeof ContentHash.Type

export const TicketDescriptionRevision = Schema.Struct({
  id: Schema.String,
  occurredAt: Schema.DateFromString,
  actor: TicketActivityActor,
  fromHash: Schema.NullOr(ContentHash),
  toHash: Schema.NullOr(ContentHash),
  available: Schema.Boolean
})
export type TicketDescriptionRevision = typeof TicketDescriptionRevision.Type

export const TicketDescriptionHistory = Schema.Struct({
  items: Schema.Array(TicketDescriptionRevision)
})
export type TicketDescriptionHistory = typeof TicketDescriptionHistory.Type

export const TicketDescriptionRevisionContent = Schema.Struct({
  id: Schema.String,
  occurredAt: Schema.DateFromString,
  actor: TicketActivityActor,
  fromHash: ContentHash,
  toHash: ContentHash,
  fromBody: Schema.String,
  toBody: Schema.String
})
export type TicketDescriptionRevisionContent =
  typeof TicketDescriptionRevisionContent.Type
