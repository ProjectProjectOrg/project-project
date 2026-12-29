import { expect, it } from "@effect/vitest"
import type * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import { HttpServerRequest } from "effect/http"
import * as Option from "effect/Option"

import { ActiveOrganization, activeOrganizationOf } from "./RequestSession"

const epoch = DateTime.toDate(DateTime.makeUnsafe(0))

const countingAuth = () => {
  const lookups: Array<Headers> = []
  const service = {
    getSession: (headers: Headers) =>
      Effect.sync(() => {
        lookups.push(headers)
        return {
          user: {
            id: "user-1",
            email: "a@example.com",
            name: "A",
            createdAt: epoch
          },
          session: {
            id: "s-1",
            expiresAt: epoch,
            activeOrganizationId: "org-db"
          }
        }
      })
  } satisfies Pick<BetterAuth.BetterAuth["Service"], "getSession">
  return { lookups, service }
}

const withRequest = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(
    effect,
    HttpServerRequest.HttpServerRequest,
    HttpServerRequest.fromWeb(new Request("http://localhost/api/me"))
  )

it.effect("reuses the organization the middleware already read", () =>
  Effect.gen(function* () {
    const auth = countingAuth()
    const active = yield* activeOrganizationOf(auth.service).pipe(
      Effect.provideService(ActiveOrganization, Option.some("org-1")),
      withRequest
    )
    const none = yield* activeOrganizationOf(auth.service).pipe(
      Effect.provideService(ActiveOrganization, Option.some(null)),
      withRequest
    )
    expect([active, none]).toEqual(["org-1", null])
    expect(auth.lookups).toHaveLength(0)
  })
)

it.effect("looks the session up when no middleware read it", () =>
  Effect.gen(function* () {
    const auth = countingAuth()
    const active = yield* activeOrganizationOf(auth.service).pipe(withRequest)
    expect(active).toBe("org-db")
    expect(auth.lookups).toHaveLength(1)
  })
)
