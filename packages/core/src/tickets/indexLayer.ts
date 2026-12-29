import * as Layer from "effect/Layer"

import * as MyTickets from "./MyTickets"
import * as TicketIndex from "./TicketIndex"
import * as TicketIndexEntries from "./TicketIndexEntries"
import * as TicketIndexMaintenance from "./TicketIndexMaintenance"
import * as TicketIndexRepairs from "./TicketIndexRepairs"
import * as TicketIndexWriter from "./TicketIndexWriter"

export const storeLayer = Layer.mergeAll(
  TicketIndex.layer,
  MyTickets.layer,
  TicketIndexWriter.layer
).pipe(Layer.provide(TicketIndexEntries.layer))

export const layer = Layer.mergeAll(
  storeLayer,
  TicketIndexMaintenance.layer
).pipe(Layer.provide(TicketIndexRepairs.layer))
