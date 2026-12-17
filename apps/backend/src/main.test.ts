// HOW WE TEST WITHOUT A REAL SERVER
// ----------------------------------------------------------------------------
// `HttpApiBuilder.toWebHandler` turns an API layer into a plain
// `(request: Request) => Promise<Response>` function. No port binding, no
// network — the full Effect pipeline runs in-process. The catch is that the
// returned function isn't enough on its own: `toWebHandler` requires the
// layer to provide `HttpApi.Api` AND `HttpServer.layerContext` (the default
// HttpRouter services that `BunHttpServer.layer` would normally bundle in).
// We merge them in below.

// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHmac } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { it } from "@effect/vitest"
import * as GitHubApps from "@pp/integration-github/GitHubApps"
import * as GitHubWebhooks from "@pp/integration-github/GitHubWebhooks"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as InstanceAdmins from "@pp/server-core/instance/InstanceAdmins"
import { AppApi, Authentication, Unauthorized } from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { afterAll, expect } from "vitest"

import { AuthHandlerLive } from "./auth/Handlers"
import { RequestValidationLive } from "./http/RequestValidation"
import {
  ApiRouterLive,
  GITHUB_WEBHOOK_MAX_BODY_BYTES,
  HealthHandlerLive,
  githubWebhookRoute,
  readGithubWebhookBody
} from "./main"

const encodeUnknownJsonSync = Schema.encodeSync(
  Schema.fromJsonString(Schema.Unknown)
)

const healthGroup = Object.values(AppApi.groups).find(
  (group) => group.identifier === "health"
)
if (!healthGroup) throw new Error("Health API group not found")

const authGroup = AppApi.groups.auth

const ApiUnderTestLive = HttpApiBuilder.layer(
  HttpApi.make(AppApi.identifier).add(healthGroup).add(authGroup)
).pipe(
  Layer.provide(HealthHandlerLive),
  Layer.provide(AuthHandlerLive),
  Layer.provide(Layer.mock(BetterAuth.BetterAuth, {})),
  Layer.provide(
    Layer.mock(InstanceAdmins.InstanceAdmins, {
      isAdmin: () => Effect.succeed(false)
    })
  ),
  Layer.provide(RequestValidationLive),
  Layer.provide(
    Layer.succeed(Authentication, {
      sessionCookie: () => Effect.fail(new Unauthorized())
    })
  ),
  Layer.provide(ApiRouterLive)
)

// One shared web handler for the whole suite.
const { handler, dispose } = HttpRouter.toWebHandler(
  ApiUnderTestLive.pipe(Layer.provideMerge(HttpServer.layerServices))
)

afterAll(() => dispose())

it.effect("GET /api/me reaches authentication instead of returning 404", () =>
  Effect.promise(async () => {
    const response = await handler(new Request("http://localhost/api/me"))
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ _tag: "Unauthorized" })
  })
)

it.effect("GET /api/health responds with status and version and a 200", () =>
  Effect.gen(function* () {
    const response = yield* Effect.promise(() =>
      handler(new Request("http://localhost/api/health"))
    )

    expect(response.status).toBe(200)

    const body = yield* Effect.promise(() => response.json())
    expect(body).toEqual({ status: "ok", version: "dev" })
  })
)

const webhookSecret = "test-webhook-secret"
const webhookApps = {
  list: () => Effect.succeed([]),
  find: () => Effect.succeed(null),
  byId: () => Effect.succeed(null),
  create: () => Effect.die("not used"),
  remove: () => Effect.void,
  auth: () => Effect.die("not used"),
  authForInstallation: () => Effect.die("not used"),
  webhookSecrets: () =>
    Effect.succeed([{ githubAppId: "1", secret: webhookSecret }]),
  installationOwner: () => Effect.succeed("1")
} satisfies GitHubApps.GitHubApps["Service"]
const jsonBody = (value: Schema.Json) => encodeUnknownJsonSync(value)

const signWebhookBody = (body: string) =>
  `sha256=${createHmac("sha256", webhookSecret).update(body).digest("hex")}`

const makeWebhookHandler = (
  service: GitHubWebhooks.GitHubWebhooks["Service"],
  apps: GitHubApps.GitHubApps["Service"] = webhookApps
) =>
  (() => {
    const web = HttpRouter.toWebHandler(
      HttpRouter.add(
        "POST",
        "/api/integrations/github/webhook",
        githubWebhookRoute.pipe(Effect.provide(BunCrypto.layerMac))
      ).pipe(
        Layer.provide(Layer.succeed(GitHubWebhooks.GitHubWebhooks, service)),
        Layer.provide(Layer.succeed(GitHubApps.GitHubApps, apps))
      )
    )
    const context = Context.merge(
      Context.make(GitHubWebhooks.GitHubWebhooks, service),
      Context.make(GitHubApps.GitHubApps, apps)
    )
    return {
      handler: (request: Request) => web.handler(request, context),
      dispose: web.dispose
    }
  })()

it.effect(
  "readGithubWebhookBody fails when the stream exceeds the byte limit",
  () =>
    Effect.gen(function* () {
      const result = yield* readGithubWebhookBody(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          body: "abcd"
        }),
        3
      ).pipe(Effect.result)

      expect(result._tag).toBe("Failure")
    })
)

it.effect(
  "github webhook route rejects bodies over the GitHub delivery limit",
  () =>
    Effect.promise(async () => {
      const { handler, dispose } = makeWebhookHandler({
        handle: () => Effect.void
      })
      try {
        const response = await handler(
          new Request("http://localhost/api/integrations/github/webhook", {
            method: "POST",
            body: "{}",
            headers: {
              "content-length": String(GITHUB_WEBHOOK_MAX_BODY_BYTES + 1),
              "x-hub-signature-256": "sha256=bad",
              "x-github-event": "installation"
            }
          })
        )
        expect(response.status).toBe(413)
        expect(await response.text()).toBe("GitHub webhook payload too large")
      } finally {
        await dispose()
      }
    })
)

it.effect("github webhook route ignores an installation another app owns", () =>
  Effect.promise(async () => {
    let handled = 0
    const { handler, dispose } = makeWebhookHandler(
      {
        handle: () =>
          Effect.sync(() => {
            handled += 1
          })
      },
      { ...webhookApps, installationOwner: () => Effect.succeed("2") }
    )
    try {
      const body = jsonBody({ action: "deleted", installation: { id: 7 } })
      const response = await handler(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": signWebhookBody(body),
            "x-github-event": "installation"
          }
        })
      )
      expect(response.status).toBe(200)
      expect(handled).toBe(0)
    } finally {
      await dispose()
    }
  })
)

it.effect("github webhook route rejects invalid signatures", () =>
  Effect.promise(async () => {
    const { handler, dispose } = makeWebhookHandler({
      handle: () => Effect.void
    })
    try {
      const response = await handler(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          body: "{}",
          headers: {
            "x-hub-signature-256": "sha256=bad",
            "x-github-event": "installation"
          }
        })
      )
      expect(response.status).toBe(401)
      expect(await response.text()).toBe("Invalid signature")
    } finally {
      await dispose()
    }
  })
)

it.effect("github webhook route requires the event header", () =>
  Effect.promise(async () => {
    const body = "{}"
    const { handler, dispose } = makeWebhookHandler({
      handle: () => Effect.void
    })
    try {
      const response = await handler(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": signWebhookBody(body)
          }
        })
      )
      expect(response.status).toBe(400)
      expect(await response.text()).toBe("Missing GitHub event")
    } finally {
      await dispose()
    }
  })
)

it.effect("github webhook route dispatches signed deliveries", () =>
  Effect.promise(async () => {
    const body = jsonBody({ action: "deleted", installation: { id: 123 } })
    const deliveries: Array<{
      event: string
      deliveryId: string | null
      body: string
    }> = []
    const { handler, dispose } = makeWebhookHandler({
      handle: (delivery) =>
        Effect.sync(() => {
          deliveries.push(delivery)
        })
    })
    try {
      const response = await handler(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": signWebhookBody(body),
            "x-github-event": "installation",
            "x-github-delivery": "delivery-1"
          }
        })
      )
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("ok")
      expect(deliveries).toEqual([
        { event: "installation", deliveryId: "delivery-1", body }
      ])
    } finally {
      await dispose()
    }
  })
)
