import { T3CodeConnections } from "@pp/integration-t3code/Connections"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { toWebHeaders } from "../http/toWebHeaders"

const publicBaseUrl = Config.String("BETTER_AUTH_URL").pipe(
  Config.withDefault("http://localhost:5173")
)

const CallbackQuery = Schema.fromURLSearchParams(
  Schema.Struct({
    code: Schema.NonEmptyString,
    state: Schema.NonEmptyString,
    iss: Schema.optional(Schema.String)
  })
)
const decodeCallbackQueryOption = Schema.decodeOption(CallbackQuery)

/** Back to the connections page, saying whether connecting worked. */
const settingsRedirect = (t3codeError?: string) =>
  Effect.gen(function* () {
    const baseUrl = yield* publicBaseUrl.pipe(Effect.orDie)
    const url = new URL("/settings/profile/connections/t3code", baseUrl)
    if (t3codeError === undefined) url.searchParams.set("t3codeConnected", "1")
    else url.searchParams.set("t3codeError", t3codeError)
    return HttpServerResponse.redirect(url.toString(), { status: 302 })
  })

/**
 * T3 Code redirects here after the member approves (or declines) in their
 * own T3 Code. A decline arrives as `?error=access_denied`.
 */
const t3codeOauthCallbackRoute = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest
  const auth = yield* BetterAuth.BetterAuth
  const session = yield* auth
    .getSession(toWebHeaders(req.headers))
    .pipe(Effect.orElseSucceed(() => null))
  if (session === null) {
    return HttpServerResponse.text("Unauthorized", { status: 401 })
  }
  const url = new URL((yield* HttpServerRequest.toWeb(req)).url)
  if (url.searchParams.get("error") === "access_denied") {
    return yield* settingsRedirect("t3code_oauth_denied")
  }
  const query = decodeCallbackQueryOption(url.searchParams)
  if (Option.isNone(query)) {
    return yield* settingsRedirect("t3code_oauth_callback_invalid")
  }
  const connections = yield* T3CodeConnections
  yield* connections.completeConnect(session.user.id, {
    code: query.value.code,
    state: query.value.state,
    iss: query.value.iss ?? null
  })
  return yield* settingsRedirect()
}).pipe(
  Effect.catchTags({
    T3CodeAddressInvalid: () =>
      settingsRedirect("t3code_oauth_callback_failed"),
    T3CodeError: ({ reason }) =>
      settingsRedirect(
        reason === "t3code_oauth_state_invalid"
          ? "t3code_oauth_callback_invalid"
          : "t3code_oauth_callback_failed"
      )
  }),
  Effect.catchCause((cause) =>
    Effect.logError("t3code oauth callback route failure", cause).pipe(
      Effect.andThen(settingsRedirect("t3code_oauth_callback_failed"))
    )
  )
)

export const t3codeOauthRoutes = HttpRouter.addAll(
  [HttpRouter.route("GET", "/callback", t3codeOauthCallbackRoute)],
  { prefix: "/api/integrations/t3code/oauth" }
)
