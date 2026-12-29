import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { HttpServerRequest } from "effect/http"
import * as Option from "effect/Option"

import { toWebHeaders } from "../http/toWebHeaders"

export const ActiveOrganization = Context.Reference<
  Option.Option<string | null>
>("@pp/backend/auth/RequestSession/ActiveOrganization", {
  defaultValue: () => Option.none()
})

export const activeOrganizationOf = (
  ba: Pick<BetterAuth.BetterAuth["Service"], "getSession">
) =>
  Effect.gen(function* () {
    const known = yield* ActiveOrganization
    if (Option.isSome(known)) return known.value
    const request = yield* HttpServerRequest.HttpServerRequest
    const session = yield* ba.getSession(toWebHeaders(request.headers))
    return session?.session.activeOrganizationId ?? null
  })
