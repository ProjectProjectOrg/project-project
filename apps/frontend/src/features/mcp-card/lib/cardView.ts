import { Page, Ticket, TicketDetail, TicketTextHit } from "@pp/shared"
import * as Data from "effect/Data"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import type { Decode } from "./bridge"

export type CardView = Data.TaggedEnum<{
  Ticket: Readonly<{ ticket: TicketDetail }>
  List: Readonly<{ tickets: ReadonlyArray<Ticket>; more: boolean }>
  Search: Readonly<{ hits: ReadonlyArray<TicketTextHit> }>
}>

export const CardView = Data.taggedEnum<CardView>()

const decodeTicket = Schema.decodeUnknownOption(TicketDetail)
const decodeList = Schema.decodeUnknownOption(Page(Ticket))
const decodeSearch = Schema.decodeUnknownOption(
  Schema.Struct({ items: Schema.Array(TicketTextHit) })
)

export const decodeCardView: Decode<CardView> = (input) =>
  decodeTicket(input).pipe(
    Option.map((ticket) => CardView.Ticket({ ticket })),
    Option.orElse(() =>
      Option.map(decodeList(input), (page) =>
        CardView.List({ tickets: page.items, more: page.nextCursor !== null })
      )
    ),
    Option.orElse(() =>
      Option.map(decodeSearch(input), ({ items }) =>
        CardView.Search({ hits: items })
      )
    )
  )
