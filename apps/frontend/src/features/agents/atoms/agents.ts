import type { StartAgentInput, TicketId } from "@pp/shared"
import * as Effect from "effect/Effect"

import { Api } from "@/api/Api"

export type StartAgentRequest = Readonly<{
  orgSlug: string
  slug: string
  ticketId: TicketId
  input: StartAgentInput
}>

export const startAgentAtom = Api.runtime.fn(
  Effect.fn("startAgent")(function* (request: StartAgentRequest) {
    return yield* Api.use((client) =>
      client.agents.start({
        params: {
          orgSlug: request.orgSlug,
          slug: request.slug,
          id: request.ticketId
        },
        payload: request.input
      })
    )
  })
)
