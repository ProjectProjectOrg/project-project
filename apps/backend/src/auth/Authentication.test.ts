import { describe, expect, it } from "@effect/vitest"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import { Authentication } from "@pp/shared"
import { APIError } from "better-auth/api"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServer } from "effect/http"
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup
} from "effect/http-api"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { AuthenticationLive } from "./Authentication"
import { ActiveOrganization } from "./RequestSession"

const ProbeApi = HttpApi.make("auth-probe").add(
  HttpApiGroup.make("probe")
    .add(HttpApiEndpoint.get("me", "/me", { success: Schema.String }))
    .middleware(Authentication)
)

const ProbeLive = HttpApiBuilder.group(ProbeApi, "probe", (handlers) =>
  handlers.handle("me", () =>
    Effect.map(ActiveOrganization, (active) =>
      Option.match(active, {
        onNone: () => "unset",
        onSome: (organizationId) => organizationId ?? "none"
      })
    )
  )
)

const epoch = DateTime.toDate(DateTime.makeUnsafe(0))

const respondWith = (
  getSessionWithCookies: BetterAuth.BetterAuth["Service"]["getSessionWithCookies"]
) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        HttpApiBuilder.layer(ProbeApi).pipe(
          Layer.provide(ProbeLive),
          Layer.provide(AuthenticationLive),
          Layer.provide(
            Layer.mock(BetterAuth.BetterAuth, { getSessionWithCookies })
          ),
          Layer.provideMerge(HttpServer.layerServices)
        ),
        { disableLogger: true }
      )
    ),
    ({ handler }) =>
      Effect.promise(() =>
        handler(
          new Request("http://localhost/me", {
            headers: { cookie: "better-auth.session_token=t" }
          })
        )
      ),
    ({ dispose }) => Effect.promise(dispose)
  )

const statusWhenSessionFailsWith = (cause: unknown) =>
  respondWith(() =>
    Effect.fail(new BetterAuth.BetterAuthError({ cause }))
  ).pipe(Effect.map((response) => response.status))

describe("AuthenticationLive", () => {
  it.effect("treats a Better Auth refusal as signed out", () =>
    Effect.gen(function* () {
      const status = yield* statusWhenSessionFailsWith(
        new APIError("UNAUTHORIZED")
      )
      expect(status).toBe(401)
    })
  )

  it.effect("reports a failure to read the session as a server error", () =>
    Effect.gen(function* () {
      const status = yield* statusWhenSessionFailsWith(
        new Error("connection refused")
      )
      expect(status).toBe(500)
    })
  )

  it.effect("passes the cookies Better Auth refreshed on to the browser", () =>
    Effect.gen(function* () {
      const response = yield* respondWith(() =>
        Effect.succeed({
          session: {
            user: {
              id: "user-1",
              email: "a@example.com",
              name: "A",
              createdAt: epoch
            },
            session: { id: "session-1", expiresAt: epoch }
          },
          cacheCookies: ["better-auth.session_data=fresh; Path=/; HttpOnly"]
        })
      )
      expect(response.status).toBe(200)
      expect(response.headers.getSetCookie()).toEqual([
        expect.stringContaining("better-auth.session_data=fresh")
      ])
    })
  )

  it.effect("hands the session's active organization to the handler", () =>
    Effect.gen(function* () {
      const response = yield* respondWith(() =>
        Effect.succeed({
          session: {
            user: {
              id: "user-1",
              email: "a@example.com",
              name: "A",
              createdAt: epoch
            },
            session: {
              id: "session-1",
              expiresAt: epoch,
              activeOrganizationId: "org-1"
            }
          },
          cacheCookies: []
        })
      )
      expect(yield* Effect.promise(() => response.json())).toBe("org-1")
    })
  )
})
