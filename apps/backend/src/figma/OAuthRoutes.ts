import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as FigmaIntegrations from "@pp/server-core/figma/FigmaIntegrations"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { toWebHeaders } from "../http/toWebHeaders"

const publicBaseUrl = Config.String("BETTER_AUTH_URL").pipe(
  Config.withDefault("http://localhost:5173")
)

const FigmaCallbackQuery = Schema.fromURLSearchParams(
  Schema.Struct({
    code: Schema.NonEmptyString,
    state: Schema.NonEmptyString
  })
)

const decodeFigmaCallbackQueryOption = Schema.decodeOption(FigmaCallbackQuery)

const profileSettingsUrl = (params?: Record<string, string>) =>
  Effect.gen(function* () {
    const baseUrl = yield* publicBaseUrl.pipe(Effect.orDie)
    const url = new URL("/settings/profile/connections/figma", baseUrl)
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value)
      }
    }
    return url.toString()
  })

const requireSession = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest
  const ba = yield* BetterAuth.BetterAuth
  const session = yield* ba
    .getSession(toWebHeaders(req.headers))
    .pipe(Effect.orElseSucceed(() => null))
  return session
})

const figmaOauthStartRoute = Effect.gen(function* () {
  const session = yield* requireSession
  if (session === null) {
    return HttpServerResponse.text("Unauthorized", { status: 401 })
  }
  const integrations = yield* FigmaIntegrations.FigmaIntegrations
  const { authorizeUrl } = yield* integrations.beginProfileConnect(
    session.user.id
  )
  return HttpServerResponse.redirect(authorizeUrl, { status: 302 })
}).pipe(
  Effect.catchTag("FigmaError", () =>
    Effect.gen(function* () {
      const redirectUrl = yield* profileSettingsUrl({
        figmaError: "figma_oauth_start_failed"
      })
      return HttpServerResponse.redirect(redirectUrl, { status: 302 })
    })
  ),
  Effect.catchCause((cause) =>
    Effect.gen(function* () {
      yield* Effect.logError("figma oauth start route failure", cause)
      const redirectUrl = yield* profileSettingsUrl({
        figmaError: "figma_oauth_start_failed"
      })
      return HttpServerResponse.redirect(redirectUrl, { status: 302 })
    })
  )
)

const figmaOauthCallbackRoute = Effect.gen(function* () {
  const session = yield* requireSession
  if (session === null) {
    return HttpServerResponse.text("Unauthorized", { status: 401 })
  }
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const url = new URL(webReq.url)
  const query = decodeFigmaCallbackQueryOption(url.searchParams)
  if (Option.isNone(query)) {
    const redirectUrl = yield* profileSettingsUrl({
      figmaError: "figma_oauth_callback_invalid"
    })
    return HttpServerResponse.redirect(redirectUrl, { status: 302 })
  }
  const integrations = yield* FigmaIntegrations.FigmaIntegrations
  yield* integrations.completeProfileConnect(
    session.user.id,
    query.value.code,
    query.value.state
  )
  const redirectUrl = yield* profileSettingsUrl()
  return HttpServerResponse.redirect(redirectUrl, { status: 302 })
}).pipe(
  Effect.catchTags({
    FigmaAuthInvalid: () =>
      Effect.gen(function* () {
        const redirectUrl = yield* profileSettingsUrl({
          figmaError: "figma_oauth_callback_invalid"
        })
        return HttpServerResponse.redirect(redirectUrl, { status: 302 })
      }),
    FigmaError: () =>
      Effect.gen(function* () {
        const redirectUrl = yield* profileSettingsUrl({
          figmaError: "figma_oauth_callback_failed"
        })
        return HttpServerResponse.redirect(redirectUrl, { status: 302 })
      })
  }),
  Effect.catchCause((cause) =>
    Effect.gen(function* () {
      yield* Effect.logError("figma oauth callback route failure", cause)
      const redirectUrl = yield* profileSettingsUrl({
        figmaError: "figma_oauth_callback_failed"
      })
      return HttpServerResponse.redirect(redirectUrl, { status: 302 })
    })
  )
)

export const figmaOauthRoutes = HttpRouter.addAll(
  [
    HttpRouter.route("GET", "/start", figmaOauthStartRoute),
    HttpRouter.route("GET", "/callback", figmaOauthCallbackRoute)
  ],
  { prefix: "/api/integrations/figma/oauth" }
)
