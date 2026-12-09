import type { InstanceEmailChange, UserId } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"

export const instanceUsersRequest = (q: string, cursor: string | undefined) =>
  ({
    _view: "instanceUsers",
    query: { q: q === "" ? undefined : q, cursor }
  }) as const

export type InstanceUsersRequest = ReturnType<typeof instanceUsersRequest>

const instanceUsersQuery = (req: InstanceUsersRequest) =>
  query("instance", "users", {
    query: req.query,
    reactivityKeys: [Keys.instanceUsers()]
  })

export const instanceUsers = Atom.family((req: InstanceUsersRequest) =>
  Atom.optimistic(instanceUsersQuery(req))
)

export const instanceUserRequest = (userId: UserId) =>
  ({ _view: "instanceUser", params: { userId } }) as const

export type InstanceUserRequest = ReturnType<typeof instanceUserRequest>

const instanceUserQuery = (req: InstanceUserRequest) =>
  query("instance", "user", {
    params: req.params,
    reactivityKeys: [Keys.instanceUsers()]
  })

export const instanceUser = Atom.family((req: InstanceUserRequest) =>
  Atom.optimistic(instanceUserQuery(req))
)

export const changeInstanceUserEmail = Atom.family((req: InstanceUserRequest) =>
  viewMutation(instanceUser(req), {
    name: "changeInstanceUserEmail",
    predict: (user, input: InstanceEmailChange) => ({
      ...user,
      email: input.email
    }),
    call: (client, payload) =>
      client.instance.changeEmail({ params: req.params, payload }),
    confirm: (_user, confirmed) => confirmed,
    publish: () => [Keys.instanceUsers()]
  })
)

export const removeInstanceUserSignIn = Atom.family(
  ({
    req,
    providerId
  }: Readonly<{ req: InstanceUserRequest; providerId: string }>) =>
    viewMutation(instanceUser(req), {
      name: "removeInstanceUserSignIn",
      predict: (user, _input: void) => ({
        ...user,
        signInMethods: user.signInMethods.filter((id) => id !== providerId)
      }),
      call: (client) =>
        client.instance.removeSignIn({
          params: { ...req.params, providerId }
        }),
      confirm: (_user, confirmed) => confirmed,
      publish: () => [Keys.instanceUsers()]
    })
)
