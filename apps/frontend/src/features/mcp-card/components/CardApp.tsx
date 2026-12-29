import * as Option from "effect/Option"
import * as Result from "effect/Result"

import { m } from "@/paraglide/messages"

import { useLookups } from "../hooks/useLookups"
import { useToolCall } from "../hooks/useToolCall"
import { CardView, decodeCardView } from "../lib/cardView"
import {
  createsTicket,
  decodeTicketUpdate,
  ticketChanges
} from "../lib/ticketChanges"
import { toolOutcome } from "../lib/toolResult"
import { CardSkeleton, Frame } from "./Frame"
import { TicketCard } from "./TicketCard"
import { SearchCard, TicketListCard } from "./TicketListCard"
import { UpdateCard } from "./UpdateCard"

export function CardApp() {
  const { args, scope, result } = useToolCall()
  const lookups = useLookups(scope)
  if (result === null) return <CardSkeleton />
  return Result.match(toolOutcome(result, decodeCardView), {
    onFailure: (message) => (
      <Frame>
        <p className="text-caption text-muted-foreground">
          {message || m.tickets_mention_card_not_available()}
        </p>
      </Frame>
    ),
    onSuccess: CardView.$match({
      Ticket: ({ ticket }) => {
        const changes = Option.match(decodeTicketUpdate(args), {
          onNone: () => [],
          onSome: (update) => ticketChanges(update, ticket)
        })
        return changes.length > 0 ? (
          <UpdateCard
            ticket={ticket}
            changes={changes}
            scope={scope}
            lookups={lookups}
          />
        ) : (
          <TicketCard
            ticket={ticket}
            created={createsTicket(args)}
            scope={scope}
            lookups={lookups}
          />
        )
      },
      List: ({ tickets, more }) => (
        <TicketListCard
          tickets={tickets}
          more={more}
          scope={scope}
          lookups={lookups}
        />
      ),
      Search: ({ hits }) => (
        <SearchCard hits={hits} scope={scope} lookups={lookups} />
      )
    })
  })
}
