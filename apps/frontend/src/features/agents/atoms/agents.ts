import type { StartAgentInput, T3CodeModelSelection } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"
import { withStart } from "@/features/agents/lib/startPrompt"
import type { TicketRequest } from "@/features/tickets/atoms/ticketDetail"

export const ticketAgents = Atom.family((req: TicketRequest) =>
  Atom.optimistic(query("agents", "list", { params: req.params }))
)

export const startAgentAtom = Atom.family((req: TicketRequest) =>
  viewMutation(ticketAgents(req), {
    name: "startAgent",
    predict: (starts, _input: StartAgentInput) => starts,
    call: (client, input) =>
      client.agents.start({ params: req.params, payload: input }),
    confirm: withStart
  }).pipe(Atom.setIdleTTL("10 minutes"))
)

export const lastAgentStart = Atom.family((_req: TicketRequest) =>
  Atom.make<Readonly<{
    input: StartAgentInput
    modelSelection: T3CodeModelSelection | null
  }> | null>(null).pipe(Atom.setIdleTTL("10 minutes"))
)
