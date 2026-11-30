import { T3CodeConnections } from "@pp/integration-t3code/Connections"
import { AppApi, CurrentUser } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

export const T3CodeHandlerLive = HttpApiBuilder.group(
  AppApi,
  "t3code",
  (handlers) =>
    handlers
      .handle("profile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.getProfile(user.id)
        })
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.beginConnect(user.id, payload.mcpUrl)
        })
      )
      .handle("checkProfile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.checkProfile(user.id)
        })
      )
      .handle("disconnectProfile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.disconnectProfile(user.id)
        })
      )
)
