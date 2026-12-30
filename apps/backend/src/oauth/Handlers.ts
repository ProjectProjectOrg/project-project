import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as OAuthApplications from "@pp/core/oauth/OAuthApplications"
import {
  AppApi,
  CurrentUser,
  DeviceCodeRejected,
  OAuthConsentRejected
} from "@pp/shared"
import { isAPIError } from "better-auth/api"
import * as Effect from "effect/Effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import * as Predicate from "effect/Predicate"

export const consentErrorToFailure = (error: BetterAuth.BetterAuthError) => {
  const { cause } = error

  if (!isAPIError(cause) || cause.statusCode < 400 || cause.statusCode >= 500) {
    return Effect.die(error)
  }

  const body = cause.body
  const oauthError: unknown = body?.error

  return Effect.logWarning("OAuth consent rejected", {
    status: cause.statusCode,
    code: body?.code,
    message: body?.message,
    oauthError: Predicate.isString(oauthError) ? oauthError : undefined
  }).pipe(Effect.andThen(Effect.fail(new OAuthConsentRejected())))
}

export const deviceErrorToFailure = (error: BetterAuth.BetterAuthError) => {
  const { cause } = error
  if (!isAPIError(cause) || cause.statusCode < 400 || cause.statusCode >= 500) {
    return Effect.die(error)
  }
  return Effect.fail(
    new DeviceCodeRejected({
      reason: cause.body?.error === "expired_token" ? "expired" : "invalid"
    })
  )
}

export const OAuthApplicationsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "oauthApplications",
  (handlers) =>
    handlers
      .handle("list", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const svc = yield* OAuthApplications.OAuthApplications
          return yield* svc.listForUser(user.id)
        })
      )
      .handle("revoke", ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const svc = yield* OAuthApplications.OAuthApplications
          yield* svc.revokeForUser(user.id, params.id)
          return { ok: true } as const
        })
      )
      .handle("consent", ({ payload }) =>
        Effect.gen(function* () {
          yield* CurrentUser
          const ba = yield* BetterAuth.BetterAuth
          const req = yield* HttpServerRequest.HttpServerRequest
          const request = yield* HttpServerRequest.toWeb(req).pipe(Effect.orDie)
          const result = yield* ba
            .submitConsent(request, payload)
            .pipe(Effect.catchTag("BetterAuthError", consentErrorToFailure))
          return { redirectURI: result.redirectURI }
        })
      )
      .handle("deviceSignIn", ({ query }) =>
        Effect.gen(function* () {
          yield* CurrentUser
          const ba = yield* BetterAuth.BetterAuth
          const req = yield* HttpServerRequest.HttpServerRequest
          const request = yield* HttpServerRequest.toWeb(req).pipe(Effect.orDie)
          return yield* ba
            .deviceSignIn(request, query.user_code)
            .pipe(Effect.catchTag("BetterAuthError", deviceErrorToFailure))
        })
      )
      .handle("decideDeviceSignIn", ({ payload }) =>
        Effect.gen(function* () {
          yield* CurrentUser
          const ba = yield* BetterAuth.BetterAuth
          const req = yield* HttpServerRequest.HttpServerRequest
          const request = yield* HttpServerRequest.toWeb(req).pipe(Effect.orDie)
          yield* ba
            .decideDeviceSignIn(request, payload)
            .pipe(Effect.catchTag("BetterAuthError", deviceErrorToFailure))
          return { ok: true } as const
        })
      )
)

export const PublicOAuthHandlerLive = HttpApiBuilder.group(
  AppApi,
  "publicOAuth",
  (handlers) =>
    handlers.handle("publicClient", ({ query }) =>
      Effect.gen(function* () {
        const ba = yield* BetterAuth.BetterAuth
        const name = yield* ba
          .getPublicClientName(query.client_id)
          .pipe(Effect.catchTag("BetterAuthError", Effect.die))
        return { name }
      })
    )
)
