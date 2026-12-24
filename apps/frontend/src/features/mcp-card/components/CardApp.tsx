import * as Result from "effect/Result"

import { m } from "@/paraglide/messages"

import { useLookups } from "../hooks/useLookups"
import { useToolCall } from "../hooks/useToolCall"
import { CardView, decodeCardView } from "../lib/cardView"
import { toolOutcome } from "../lib/toolResult"
import { CardSkeleton, Frame } from "./Frame"
import { TicketCard } from "./TicketCard"
import { SearchCard, TicketListCard } from "./TicketListCard"

export function CardApp() {
  const { scope, result } = useToolCall()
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
      Ticket: ({ ticket }) => (
        <TicketCard ticket={ticket} scope={scope} lookups={lookups} />
      ),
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
