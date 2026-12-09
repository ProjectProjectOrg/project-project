import * as InstanceUsers from "@pp/server-core/instance/InstanceUsers"
import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

export const InstanceHandlerLive = HttpApiBuilder.group(
  AppApi,
  "instance",
  (handlers) =>
    handlers
      .handle("users", ({ query }) =>
        Effect.flatMap(InstanceUsers.InstanceUsers, (users) =>
          users.list(query)
        )
      )
      .handle("user", ({ params }) =>
        Effect.flatMap(InstanceUsers.InstanceUsers, (users) =>
          users.get(params.userId)
        )
      )
)
