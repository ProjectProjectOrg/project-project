import * as InstanceUsers from "@pp/server-core/instance/InstanceUsers"
import { AppApi, CurrentUser } from "@pp/shared"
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
      .handle("changeEmail", ({ params, payload }) =>
        Effect.gen(function* () {
          const users = yield* InstanceUsers.InstanceUsers
          const actor = yield* CurrentUser
          return yield* users.changeEmail(actor, params.userId, payload.email)
        })
      )
      .handle("removeSignIn", ({ params }) =>
        Effect.gen(function* () {
          const users = yield* InstanceUsers.InstanceUsers
          const actor = yield* CurrentUser
          return yield* users.removeSignIn(
            actor,
            params.userId,
            params.providerId
          )
        })
      )
      .handle("signOutUser", ({ params }) =>
        Effect.gen(function* () {
          const users = yield* InstanceUsers.InstanceUsers
          const actor = yield* CurrentUser
          return yield* users.signOut(actor, params.userId)
        })
      )
      .handle("setUserDisabled", ({ params, payload }) =>
        Effect.gen(function* () {
          const users = yield* InstanceUsers.InstanceUsers
          const actor = yield* CurrentUser
          return yield* users.setDisabled(
            actor,
            params.userId,
            payload.disabled
          )
        })
      )
)
