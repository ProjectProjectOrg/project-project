import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { AgentStarts } from "./AgentStarts"

export const AgentsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "agents",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        Effect.flatMap(AgentStarts, (starts) => starts.list(params.id))
      )
      .handle("start", ({ params, payload }) =>
        Effect.flatMap(AgentStarts, (starts) =>
          starts.start(params.id, payload)
        )
      )
)
