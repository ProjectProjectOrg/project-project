import type { TicketId } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

export type DescriptionHistoryTarget = Readonly<{
  orgSlug: string
  slug: string
  ticketId: TicketId
}>

export const descriptionHistoryTarget =
  Atom.make<DescriptionHistoryTarget | null>(null).pipe(Atom.keepAlive)
