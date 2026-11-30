// THE AUTHENTICATION MIDDLEWARE — LIVE IMPLEMENTATION.
// ============================================================================
// The `Authentication` Tag, the `CurrentUser` Tag, and the cookie security
// scheme are all declared in `packages/shared/src/auth/Authentication.ts`. This
// file *implements* the Live Layer — the runtime logic that reads the cookie,
// asks Better Auth who's logged in, and either provides a `User` to the
// handler or fails with `Unauthorized`.
//
// SHAPE OF AN HTTPAPIMIDDLEWARE LIVE LAYER
// ----------------------------------------------------------------------------
// `HttpApiMiddleware.Tag` produces a class that, like any Effect service, you
// implement via `Layer.effect`. The shape is "for each declared security
// scheme, an Effect that returns the `provides` type or fails with the
// `failure` type". Here we have one scheme (`sessionCookie`), so the
// implementation is one method.
//
// The framework parses the cookie according to the `HttpApiSecurity.apiKey`
// declaration and passes its value as the function argument. We don't
// actually use that argument — Better Auth wants the *full* request headers,
// not just the cookie value — but the framework still enforces "cookie must
// be present" as a precondition. Without one, the request short-circuits
// with `Unauthorized` *before* this function runs.
//
// `getSession` also returns `null` when the cookie is structurally valid but
// expired/revoked. That isn't a Promise rejection, just a `null` result — we
// translate it to `Unauthorized` explicitly.
//
// DEPENDENCY DIRECTION
// ----------------------------------------------------------------------------
// `AuthenticationLive` requires `BetterAuth`. `BetterAuthLive` provides it.
// In `main.ts`, both must be reachable from the server layer; the standard
// way is to provide `BetterAuthLive` somewhere underneath `AuthenticationLive`
// in the `Layer.provide` chain.

import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import {
  ActivityActor,
  Authentication,
  CurrentUser,
  Unauthorized,
  viewerCookieName
} from "@pp/shared"
import * as Effect from "effect/Effect"
import {
  Cookies,
  HttpEffect,
  HttpServerRequest,
  HttpServerResponse
} from "effect/http"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"

import { toWebHeaders } from "../http/toWebHeaders"
import { isClientRefusal } from "../organizations/Handlers"
import { ActiveOrganization } from "./RequestSession"

export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const ba = yield* BetterAuth.BetterAuth

    return Authentication.of({
      sessionCookie: (httpEffect, _options) =>
        Effect.gen(function* () {
          const req = yield* HttpServerRequest.HttpServerRequest
          const { session, cacheCookies } = yield* ba
            .getSessionWithCookies(toWebHeaders(req.headers))
            .pipe(
              Effect.catchTag("BetterAuthError", (error) =>
                isClientRefusal(error)
                  ? Effect.succeed({ session: null, cacheCookies: [] })
                  : Effect.die(error)
              )
            )

          if (cacheCookies.length > 0) {
            const cookies = Cookies.fromSetCookie(cacheCookies)
            yield* HttpEffect.appendPreResponseHandler((_request, response) =>
              Effect.succeed(HttpServerResponse.mergeCookies(response, cookies))
            )
          }

          if (session === null) {
            yield* HttpEffect.appendPreResponseHandler((_request, response) =>
              Effect.succeed(
                HttpServerResponse.expireCookieUnsafe(
                  response,
                  viewerCookieName,
                  {
                    path: "/"
                  }
                )
              )
            )
            return yield* new Unauthorized()
          }
          // Shape Better Auth's user into the shared `User` schema. The fields
          // line up by name, but Better Auth types `image` as
          // `string | null | undefined` (optional + nullable), whereas our
          // wire schema is `Schema.NullOr(Schema.String)` — strictly
          // `string | null`. Normalize `undefined → null` here so the seam
          // stays narrow. This is exactly the DTO mapping the schema exists
          // to host: even when the fields look identical, the codec is the
          // contract, not the source struct.
          const { id, email, name, image, createdAt } = session.user
          // `username` was added via Better Auth's `additionalFields`; it
          // shows up at runtime but isn't on the inferred type. Cast at the
          // seam — the schema is what guards the wire.
          const username =
            (session.user as { username?: string | null }).username ?? null
          return yield* httpEffect.pipe(
            Effect.provideService(
              ActiveOrganization,
              Option.some(session.session.activeOrganizationId ?? null)
            ),
            Effect.provideService(ActivityActor, ActivityActor.user(id)),
            Effect.provideService(CurrentUser, {
              id,
              email,
              name,
              username,
              image: image ?? null,
              createdAt
            })
          )
        })
    })
  })
)
