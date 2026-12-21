import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import { UserId, type CurrentUser } from "@pp/shared"
import * as Effect from "effect/Effect"
import type { HttpServerRequest } from "effect/http"
import * as Schema from "effect/Schema"

import { toWebHeaders } from "./toWebHeaders"

const decodeUserId = Schema.decodeSync(UserId)

export const requestSession = Effect.fn("requestSession")(function* (
  request: HttpServerRequest.HttpServerRequest
) {
  const auth = yield* BetterAuth.BetterAuth
  const session = yield* auth
    .getSession(toWebHeaders(request.headers))
    .pipe(Effect.orElseSucceed(() => null))
  if (session === null) return null
  const { id, email, name, username, image, createdAt } = session.user
  const viewer = {
    id: decodeUserId(id),
    email,
    name,
    username: username ?? null,
    image: image ?? null,
    createdAt
  } satisfies CurrentUser["Service"]
  return { viewer, expiresAt: session.session.expiresAt }
})
