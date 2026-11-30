import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as Users from "@pp/server-core/users/Users"
import { CurrentUser } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"

import { toWebHeaders } from "../http/toWebHeaders"
import { T3CodeProjectIcons } from "./ProjectIcons"

export const T3CODE_ICON_PATH = "/api/orgs/:orgSlug/t3code/icon"

const notFound = HttpServerResponse.text("Not Found", { status: 404 })

/**
 * `GET /api/orgs/:orgSlug/t3code/icon?repo=owner/name&path=…`: a T3 Code
 * project's favicon from its GitHub repository. Kept by the browser for a
 * day; an SVG can't run anything, even opened on its own.
 */
export const t3codeIconRoute = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest
  const url = new URL((yield* HttpServerRequest.toWeb(req)).url)
  const orgSlug = url.pathname.split("/")[3] ?? ""
  const repo = url.searchParams.get("repo") ?? ""
  const path = url.searchParams.get("path") ?? ""

  const auth = yield* BetterAuth.BetterAuth
  const session = yield* auth
    .getSession(toWebHeaders(req.headers))
    .pipe(Effect.orElseSucceed(() => null))
  const [viewer] =
    session === null
      ? []
      : yield* Effect.flatMap(Users.Users, (users) =>
          users.fullByIds([session.user.id])
        )
  if (viewer === undefined) {
    return HttpServerResponse.text("Unauthorized", { status: 401 })
  }

  const icons = yield* T3CodeProjectIcons
  const icon = yield* icons
    .icon(orgSlug, repo, path)
    .pipe(Effect.provideService(CurrentUser, viewer))
  if (icon === null) {
    return HttpServerResponse.text("Not Found", {
      status: 404,
      headers: { "cache-control": "private, max-age=3600" }
    })
  }
  return HttpServerResponse.uint8Array(icon.bytes, {
    contentType: icon.contentType,
    headers: {
      "cache-control": "private, max-age=86400, stale-while-revalidate=604800",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    }
  })
}).pipe(
  Effect.catchTags({ NotFound: () => Effect.succeed(notFound) }),
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("t3code icon route failure", cause),
      Effect.succeed(HttpServerResponse.text("Icon failed", { status: 500 }))
    )
  )
)
