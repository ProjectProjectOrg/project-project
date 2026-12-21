import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import { UserId, type CurrentUser } from "@pp/shared"
import * as Effect from "effect/Effect"
import type { HttpServerRequest } from "effect/http"
import * as Schema from "effect/Schema"

import { toWebHeaders } from "./toWebHeaders"

const decodeUserId = Schema.decodeSync(UserId)

export const requestSession = Effect.fn("requestSession")(function* (
  request: HttpServerRequest.HttpServerRequest,
  options?: Readonly<{ revalidate: true }>
) {
  const auth = yield* BetterAuth.BetterAuth
  const session = yield* auth
    .getSession(toWebHeaders(request.headers), options)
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
  return {
    id: session.session.id,
    viewer,
    expiresAt: session.session.expiresAt
  }
})
