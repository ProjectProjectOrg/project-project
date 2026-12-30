import { it } from "@effect/vitest"
import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { expect, vi } from "vitest"

type ConsentInput = Readonly<{ accept: boolean; oauth_query: string }>

const mocks = vi.hoisted(() => ({
  oauth2Consent:
    vi.fn<
      (
        input: Readonly<{ body: ConsentInput }>
      ) => Promise<Readonly<{ url: string }>>
    >()
}))

import { BetterAuthLive } from "./BetterAuth"
import { AuthInstance } from "./config"

const consentOnly = {
  auth: { api: { oauth2Consent: mocks.oauth2Consent } },
  db: {},
  mcpResource: "http://localhost/mcp",
  toolsResource: "http://localhost/api/v1/tools",
  signInProviders: []
}
// oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- a real better-auth instance writes to the database on creation, and this test only needs its consent endpoint
const instance = consentOnly as unknown as AuthInstance["Service"]

const BetterAuthTest = BetterAuthLive.pipe(
  Layer.provide(Layer.succeed(AuthInstance, instance))
)

it.effect("passes the HTTP request through when accepting OAuth consent", () =>
  Effect.gen(function* () {
    const request = new Request(
      "http://localhost/api/oauth-applications/consent",
      {
        method: "POST",
        headers: { cookie: "session=fixture" }
      }
    )
    const input = { accept: true, oauth_query: "signed-query" }
    mocks.oauth2Consent.mockResolvedValue({
      url: "http://localhost/callback?code=fixture"
    })

    const result = yield* Effect.gen(function* () {
      const service = yield* BetterAuth.BetterAuth
      return yield* service.submitConsent(request, input)
    }).pipe(Effect.provide(BetterAuthTest))

    expect(mocks.oauth2Consent).toHaveBeenCalledWith({
      asResponse: false,
      request,
      headers: request.headers,
      body: input
    })
    expect(result).toEqual({
      redirectURI: "http://localhost/callback?code=fixture"
    })
  })
)
