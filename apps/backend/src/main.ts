// Backend entry point. This file's only job is to wire up the HttpApi from
// the shared package, attach an implementation, and run the resulting Layer
// on a Bun HTTP server.
//
// THE EFFECT MENTAL MODEL (one paragraph)
// ----------------------------------------------------------------------------
// An `Effect<A, E, R>` is a *description* of a computation. It does nothing
// until it is run by a runtime. `Layer<ROut, E, RIn>` is a description of how
// to construct services (the things in the `R` channel). You compose layers
// to build the dependency graph for your program, then a runtime resolves
// it. For HTTP, `@effect/platform` provides ready-made layers: one to
// implement an HttpApi (`HttpApiBuilder.api`), one to actually listen on a
// port (`BunHttpServer.layer` from `@effect/platform-bun`).
//
// WHAT'S IN THIS FILE
// ----------------------------------------------------------------------------
// Handler groups implement the contract from `@pp/shared`, and the
// runtime module provides the service graph they call into. Three mounts under
// the shared `/api` namespace coexist on the same
// Bun server:
//
//   - `/api/auth/*` — handed off to Better Auth's own request handler,
//                     mounted as a raw web app (it has its own routing,
//                     schemas, and cookie management).
//   - `/api/integrations/github/*` — GitHub App setup, OAuth callback, and
//                                    webhook endpoints.
//   - `/api/*`      — handled by the typed HttpApi pipeline (`/api/me`,
//                     `/api/health`, `/api/db/ping`).
//
// Order matters: `/api/auth` is registered first so its more-specific prefix
// wins the match; `/api/*` is the catch-all for everything else.
//
// The `/api` prefix is owned by the backend, not the frontend dev server.
// Vite's proxy in `apps/frontend/vite.config.ts` is a pure forwarder —
// no path rewriting — so a browser request to `:5173/api/me` arrives here
// as `:3000/api/me` exactly. Direct backend curls (`curl :3000/api/me`)
// hit the same path the frontend does.
//
// The HTTP wiring lives at the bottom in `ServerLive`: an `HttpRouter` with two
// `mountApp` calls, an explicit `Effect.catchTag("RouteNotFound", ...)`
// fallback, and transport-specific layers around the shared backend runtime.
//
// MENTAL MODEL REMINDERS
// ----------------------------------------------------------------------------
// - `Effect<A, E, R>` is a description; nothing runs until a runtime executes
//   it. `Layer<ROut, E, RIn>` is a description of how to construct the `R`
//   side. We compose layers to build the dependency graph and let the Bun
//   runtime resolve it.
// - `Layer.provide` is directional ("this needs that underneath"); `Layer.merge`
//   is parallel. The backend service graph lives in `runtime.ts`; this file adds
//   the HTTP transport and route mounts around it.
// - `Layer.launch` rather than `Effect.runPromise` because layers describe
//   long-lived resources; launch keeps the server alive for the lifetime of
//   the process. `BunRuntime.runMain` adds Bun-specific signal handling and
//   exit-code mapping.
import { TicketActivityRecoveryLive } from "@pp/core/activity/TicketActivityRecoveryLive"
import { AttachmentReaperLive } from "@pp/core/attachments/AttachmentReaperLive"
import * as BetterAuth from "@pp/core/auth/BetterAuth"
import { DocIndexRebuildLive } from "@pp/core/docs/Docs"
import { FeedbackDispatcherLive } from "@pp/core/feedback/FeedbackDelivery"
import { GitStateSweepLive } from "@pp/core/git/GitStateSweep"
import { SprintMigrationLive } from "@pp/core/groups/SprintMigration"
import { LibraryMigrationLive } from "@pp/core/library/LibraryMigrationLive"
import * as ProjectImports from "@pp/core/projects/ProjectImports"
import { TicketIndexReconcilerLive } from "@pp/core/tickets/TicketIndexReconcilerLive"
import { TicketRankBackfillLive } from "@pp/core/tickets/TicketRankBackfill"
import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import { projectIndex } from "@pp/db/schema"
import { EverhourRuntimeLive } from "@pp/integration-everhour/Runtime"
import * as GitHubApps from "@pp/integration-github/GitHubApps"
import * as GitHubIntegrations from "@pp/integration-github/GitHubIntegrations"
import * as GitHubWebhooks from "@pp/integration-github/GitHubWebhooks"
import { SlackRuntimeLive } from "@pp/integration-slack/Runtime"
import {
  AppApi,
  DOC_ROOM_MESSAGE_MAX_BYTES,
  PROJECT_IMPORT_MAX_BYTES
} from "@pp/shared"
import { count } from "drizzle-orm"
import * as Config from "effect/Config"
import { Mac } from "effect/crypto"
import * as Effect from "effect/Effect"
import * as Hex from "effect/encoding/Hex"
import {
  FetchHttpClient,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse
} from "effect/http"
import { HttpApiBuilder, HttpApiSwagger } from "effect/http-api"
import * as Layer from "effect/Layer"
import { OtlpSerialization, OtlpTracer } from "effect/observability"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

import { TicketActivityHandlerLive } from "./activity/Handlers"
import { AgentsHandlerLive } from "./agents/Handlers"
import { AttachmentsHandlerLive } from "./attachments/Handlers"
import { attachmentRoutes } from "./attachments/Routes"
import { attachmentUploadRoute } from "./attachments/UploadRoutes"
import { AuthHandlerLive, PublicAuthHandlerLive } from "./auth/Handlers"
import { isClosedAuthPath } from "./auth/orgAccess"
import { ChangelogMediaRouteLive } from "./changelog/mediaRoute"
import { ChangelogHandlerLive } from "./changelog/readChangelog"
import { CliInstallRouteLive } from "./cli/InstallRoutes"
import { CommentsHandlerLive } from "./comments/Handlers"
import {
  DOC_ROOM_BACKLOG_BYTES,
  DOC_ROOM_PATH,
  docRoomRoute
} from "./docs/DocRoomRoute"
import { DocsHandlerLive } from "./docs/DocsHandlers"
import { EverhourHandlerLive } from "./everhour/Handlers"
import { everhourWebhookRoutes } from "./everhour/WebhookRoutes"
import {
  FeedbackHandlerLive,
  FeedbackIntakeHandlerLive
} from "./feedback/Handlers"
import { FigmaHandlerLive } from "./figma/Handlers"
import { figmaOauthRoutes } from "./figma/OAuthRoutes"
import { figmaThumbnailRoutes } from "./figma/ThumbnailRoutes"
import { GitAutomationHandlerLive } from "./git/Handlers"
import { GroupsHandlerLive } from "./groups/Handlers"
import { BodyLimitLive } from "./http/bodyLimit"
import { FrontendRouteLive } from "./http/frontendRoute"
import { InboxHandlerLive } from "./inbox/Handlers"
import { InstanceHandlerLive } from "./instance/Handlers"
import { JiraHandlerLive } from "./jira/Handlers"
import { JiraMigrationsHandlerLive } from "./jira/MigrationHandlers"
import { jiraOauthRoutes } from "./jira/OAuthRoutes"
import { LibraryHandlerLive } from "./library/Handlers"
import { LinkPreviewsHandlerLive } from "./linkPreviews/Handlers"
import { McpLive } from "./mcp/Mcp"
import {
  OAuthApplicationsHandlerLive,
  PublicOAuthHandlerLive
} from "./oauth/Handlers"
import { OrgEmailHandlerLive } from "./organizations/EmailHandlers"
import { OrgHandlerLive } from "./organizations/Handlers"
import { InvitationsHandlerLive } from "./organizations/InvitationHandlers"
import { SidebarPinsHandlerLive } from "./pins/Handlers"
import { ProjectsHandlerLive } from "./projects/Handlers"
import { ProjectImportsHandlerLive } from "./projects/ImportHandlers"
import { ProjectReferencesHandlerLive } from "./projects/ReferenceHandlers"
import { BackendHttpServicesLive, BackendInfrastructureLive } from "./runtime"
import { SlackHandlerLive } from "./slack/Handlers"
import { slackOAuthRoutes } from "./slack/OAuthRoutes"
import { StatusesHandlerLive } from "./statuses/Handlers"
import { StorageHandlerLive } from "./storage/Handlers"
import { TicketSubscriptionsHandlerLive } from "./subscriptions/Handlers"
import { T3CodeHandlerLive } from "./t3code/Handlers"
import { t3codeOauthRoutes } from "./t3code/OAuthRoutes"
import { T3CODE_ICON_PATH, t3codeIconRoute } from "./t3code/ProjectIconRoutes"
import { TagsHandlerLive } from "./tags/Handlers"
import { TicketsHandlerLive } from "./tickets/Handlers"
import { ToolsRouteLive } from "./tools/http"
import { ViewsHandlerLive } from "./views/Handlers"

// Exported so tests can compose them without booting a real Bun server.
export const HealthHandlerLive = HttpApiBuilder.group(
  AppApi,
  "health",
  (handlers) =>
    handlers.handle("get", () =>
      Effect.gen(function* () {
        const version = yield* Config.String("APP_VERSION").pipe(
          Config.withDefault("")
        )
        return { status: "ok" as const, version: version || "dev" }
      }).pipe(Effect.orDie)
    )
)

export const DbHandlerLive = HttpApiBuilder.group(AppApi, "db", (handlers) =>
  handlers.handle("ping", () =>
    Effect.gen(function* () {
      const db = yield* Db
      const [{ value }] = yield* db
        .select({ value: count() })
        .from(projectIndex)
        .where(publishedProject())
      return { projectCount: value }
    }).pipe(Effect.orDie)
  )
)

const betterAuthApp = Effect.gen(function* () {
  const ba = yield* BetterAuth.BetterAuth
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  if (isClosedAuthPath(new URL(webReq.url).pathname)) {
    return HttpServerResponse.text("Not Found", { status: 404 })
  }
  const webRes = yield* ba.handler(webReq)
  return HttpServerResponse.fromWeb(webRes)
}).pipe(
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("auth route failure", cause),
      Effect.succeed(HttpServerResponse.text("Auth error", { status: 500 }))
    )
  )
)

export const ApiRoutesLive = HttpApiBuilder.layer(AppApi).pipe(
  Layer.provide(Layer.mergeAll(HealthHandlerLive, ChangelogHandlerLive)),
  Layer.provide(DbHandlerLive),
  Layer.provide(AuthHandlerLive),
  Layer.provide(OrgHandlerLive),
  Layer.provide(InvitationsHandlerLive),
  Layer.provide(
    Layer.mergeAll(
      ProjectsHandlerLive,
      ProjectImportsHandlerLive,
      ProjectReferencesHandlerLive,
      DocsHandlerLive
    )
  ),
  Layer.provide(EverhourHandlerLive),
  Layer.provide(
    Layer.mergeAll(
      FigmaHandlerLive,
      SlackHandlerLive,
      LinkPreviewsHandlerLive,
      T3CodeHandlerLive,
      AgentsHandlerLive
    )
  ),
  Layer.provide(JiraHandlerLive),
  Layer.provide(JiraMigrationsHandlerLive),
  Layer.provide(TicketsHandlerLive),
  Layer.provide(
    Layer.mergeAll(
      CommentsHandlerLive,
      TicketActivityHandlerLive,
      TicketSubscriptionsHandlerLive,
      InboxHandlerLive,
      SidebarPinsHandlerLive,
      InstanceHandlerLive
    )
  ),
  Layer.provide(TagsHandlerLive),
  Layer.provide(Layer.mergeAll(StatusesHandlerLive, GitAutomationHandlerLive)),
  Layer.provide(GroupsHandlerLive),
  Layer.provide(Layer.mergeAll(LibraryHandlerLive, ViewsHandlerLive)),
  Layer.provide(OAuthApplicationsHandlerLive),
  Layer.provide(Layer.mergeAll(PublicOAuthHandlerLive, PublicAuthHandlerLive)),
  Layer.provide(
    Layer.mergeAll(
      StorageHandlerLive,
      OrgEmailHandlerLive,
      FeedbackHandlerLive,
      FeedbackIntakeHandlerLive
    )
  ),
  Layer.provide(AttachmentsHandlerLive)
)

const makeApiLive = (services: typeof BackendHttpServicesLive) =>
  ApiRoutesLive.pipe(Layer.provide(services))

export const ApiLive = makeApiLive(BackendHttpServicesLive)

// Swagger UI lives under /api/docs and reads /api/docs/swagger.json (the
// derived OpenAPI spec). Both are implemented by `HttpApiSwagger.layer({...})`,
// which we mount alongside our typed handlers in the same Layer chain — no
// extra mountApp call needed; the layer adds routes to the api group.
const SwaggerLive = HttpApiSwagger.layer(AppApi, { path: "/docs" })

const badRequest = (message: string) =>
  HttpServerResponse.text(message, { status: 400 })

const GithubSetupQuery = Schema.fromURLSearchParams(
  Schema.Struct({
    state: Schema.NonEmptyString,
    installation_id: Schema.NonEmptyString
  })
)

const decodeGithubSetupQueryOption = Schema.decodeOption(GithubSetupQuery)
const GithubCallbackQuery = Schema.fromURLSearchParams(
  Schema.Struct({
    state: Schema.NonEmptyString,
    code: Schema.NonEmptyString
  })
)

const decodeGithubCallbackQueryOption = Schema.decodeOption(GithubCallbackQuery)

const githubSetupRoute = Effect.gen(function* () {
  const integrations = yield* GitHubIntegrations.GitHubIntegrations
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const url = new URL(webReq.url)
  const query = decodeGithubSetupQueryOption(url.searchParams)
  if (Option.isNone(query)) return badRequest("Missing GitHub setup state")
  const { authorizeUrl } = yield* integrations.completeSetup(
    query.value.state,
    query.value.installation_id
  )
  return HttpServerResponse.redirect(authorizeUrl)
}).pipe(
  Effect.catchTags({
    NotFound: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub setup expired", { status: 404 })
      ),
    GitHubError: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub setup failed", { status: 500 })
      )
  }),
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("github setup route failure", cause),
      Effect.succeed(
        HttpServerResponse.text("GitHub setup failed", { status: 500 })
      )
    )
  )
)

const githubCallbackRoute = Effect.gen(function* () {
  const integrations = yield* GitHubIntegrations.GitHubIntegrations
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const url = new URL(webReq.url)
  const query = decodeGithubCallbackQueryOption(url.searchParams)
  if (Option.isNone(query)) return badRequest("Missing GitHub callback state")
  const { redirectUrl } = yield* integrations.completeCallback(
    query.value.state,
    query.value.code
  )
  return HttpServerResponse.redirect(redirectUrl)
}).pipe(
  Effect.catchTags({
    NotFound: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub callback expired", { status: 404 })
      ),
    Forbidden: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub installation was not verified", {
          status: 403
        })
      ),
    GitHubError: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub callback failed", { status: 500 })
      )
  }),
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("github callback route failure", cause),
      Effect.succeed(
        HttpServerResponse.text("GitHub callback failed", { status: 500 })
      )
    )
  )
)

const githubManifestRoute = Effect.gen(function* () {
  const integrations = yield* GitHubIntegrations.GitHubIntegrations
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const url = new URL(webReq.url)
  const query = decodeGithubCallbackQueryOption(url.searchParams)
  if (Option.isNone(query)) return badRequest("Missing GitHub manifest state")
  const { redirectUrl } = yield* integrations.completeAppManifest(
    query.value.state,
    query.value.code
  )
  return HttpServerResponse.redirect(redirectUrl)
}).pipe(
  Effect.catchTags({
    NotFound: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub App setup expired", { status: 404 })
      ),
    Forbidden: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub App setup is not allowed", {
          status: 403
        })
      ),
    GitHubError: () =>
      Effect.succeed(
        HttpServerResponse.text("GitHub App setup failed", { status: 500 })
      )
  }),
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("github manifest route failure", cause),
      Effect.succeed(
        HttpServerResponse.text("GitHub App setup failed", { status: 500 })
      )
    )
  )
)

const encoder = new TextEncoder()

export const verifyGithubWebhook = Effect.fn("verifyGithubWebhook")(
  function* (body: string, signature: string | null, secret: string) {
    if (!signature?.startsWith("sha256=")) return false
    const tag = Hex.decode(signature.slice("sha256=".length))
    if (Result.isFailure(tag)) return false
    const mac = yield* Mac.Mac
    const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(secret))
    return yield* mac.verify(key, tag.success, encoder.encode(body))
  },
  Effect.catchTag("CryptoError", () => Effect.succeed(false))
)

export const GITHUB_WEBHOOK_MAX_BODY_BYTES = 25 * 1024 * 1024

class GithubWebhookBodyTooLarge extends Schema.TaggedError<GithubWebhookBodyTooLarge>()(
  "GithubWebhookBodyTooLarge",
  {}
) {}

class GithubWebhookBodyReadError extends Schema.TaggedError<GithubWebhookBodyReadError>()(
  "GithubWebhookBodyReadError",
  { cause: Schema.Unknown }
) {}

const isGithubWebhookBodyTooLarge = Schema.is(GithubWebhookBodyTooLarge)

export const readGithubWebhookBody = (
  webReq: Request,
  maxBytes = GITHUB_WEBHOOK_MAX_BODY_BYTES
) =>
  Effect.tryPromise({
    try: async () => {
      const lengthHeader = webReq.headers.get("content-length")
      const contentLength = lengthHeader === null ? null : Number(lengthHeader)
      if (
        contentLength !== null &&
        Number.isFinite(contentLength) &&
        contentLength > maxBytes
      ) {
        throw new GithubWebhookBodyTooLarge()
      }

      const reader = webReq.body?.getReader()
      if (!reader) return ""

      const decoder = new TextDecoder()
      const chunks: Array<string> = []
      let bytes = 0

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > maxBytes) {
          await reader.cancel()
          throw new GithubWebhookBodyTooLarge()
        }
        chunks.push(decoder.decode(value, { stream: true }))
      }

      chunks.push(decoder.decode())
      return chunks.join("")
    },
    catch: (cause) =>
      isGithubWebhookBodyTooLarge(cause)
        ? cause
        : new GithubWebhookBodyReadError({ cause })
  })

const decodeGithubWebhookInstallation = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      installation: Schema.optional(
        Schema.NullOr(
          Schema.Struct({ id: Schema.Union([Schema.String, Schema.Finite]) })
        )
      )
    })
  )
)

export const githubWebhookRoute = Effect.gen(function* () {
  const webhooks = yield* GitHubWebhooks.GitHubWebhooks
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const body = yield* readGithubWebhookBody(webReq).pipe(
    Effect.catchTag("GithubWebhookBodyTooLarge", () => Effect.succeed(null))
  )
  if (body === null) {
    return HttpServerResponse.text("GitHub webhook payload too large", {
      status: 413
    })
  }
  const apps = yield* GitHubApps.GitHubApps
  const secrets = yield* apps.webhookSecrets(
    webReq.headers.get("x-github-hook-installation-target-id")
  )
  const signature = webReq.headers.get("x-hub-signature-256")
  const verifiedApps = (yield* Effect.filter(secrets, (app) =>
    verifyGithubWebhook(body, signature, app.secret)
  )).map((app) => app.githubAppId)
  if (verifiedApps.length === 0) {
    return HttpServerResponse.text("Invalid signature", { status: 401 })
  }
  const installationId = Option.flatMap(
    decodeGithubWebhookInstallation(body),
    (payload) => Option.fromNullishOr(payload.installation?.id)
  )
  if (Option.isSome(installationId)) {
    const owner = yield* apps.installationOwner(String(installationId.value))
    if (owner === null || !verifiedApps.includes(owner)) {
      return HttpServerResponse.text("ok")
    }
  }
  const event = webReq.headers.get("x-github-event")
  if (!event) {
    return badRequest("Missing GitHub event")
  }
  yield* webhooks.handle({
    event,
    deliveryId: webReq.headers.get("x-github-delivery"),
    body
  })
  return HttpServerResponse.text("ok")
}).pipe(
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("github webhook route failure", cause),
      Effect.succeed(
        HttpServerResponse.text("GitHub webhook failed", { status: 500 })
      )
    )
  )
)

const githubIntegrationRoutes = HttpRouter.addAll(
  [
    HttpRouter.route("GET", "/setup", githubSetupRoute),
    HttpRouter.route("GET", "/callback", githubCallbackRoute),
    HttpRouter.route("GET", "/manifest", githubManifestRoute),
    HttpRouter.route("POST", "/webhook", githubWebhookRoute)
  ],
  { prefix: "/api/integrations/github" }
)

export const ApiRouterLive = Layer.effect(
  HttpRouter.HttpRouter,
  Effect.map(HttpRouter.HttpRouter, (router) => router.prefixed("/api"))
)

export const makeRouteLive = (services: typeof BackendHttpServicesLive) =>
  Layer.mergeAll(
    BodyLimitLive,
    HttpRouter.add("*", "/api/auth/*", betterAuthApp),
    HttpRouter.add("*", "/.well-known/*", betterAuthApp),
    githubIntegrationRoutes,
    everhourWebhookRoutes,
    figmaOauthRoutes,
    slackOAuthRoutes,
    jiraOauthRoutes,
    t3codeOauthRoutes,
    HttpRouter.add(
      "GET",
      "/api/figma-thumbnails/:orgSlug/:linkId",
      figmaThumbnailRoutes
    ),
    HttpRouter.add("GET", T3CODE_ICON_PATH, t3codeIconRoute),
    HttpRouter.add(
      "GET",
      "/api/attachments/:orgSlug/:attachmentId",
      attachmentRoutes
    ),
    HttpRouter.add("POST", "/api/attachment-uploads", attachmentUploadRoute),
    HttpRouter.add("GET", DOC_ROOM_PATH, docRoomRoute),
    ChangelogMediaRouteLive,
    McpLive,
    ToolsRouteLive,
    CliInstallRouteLive,
    FrontendRouteLive,
    Layer.mergeAll(makeApiLive(services), SwaggerLive).pipe(
      Layer.provide(ApiRouterLive)
    )
  )

export const RouteLive = makeRouteLive(BackendHttpServicesLive)

const LibraryMigrationBootLive = LibraryMigrationLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const SprintMigrationBootLive = SprintMigrationLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const RankBackfillLive = TicketRankBackfillLive.pipe(
  Layer.provide(SprintMigrationBootLive),
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const ServerLive = HttpRouter.serve(RouteLive).pipe(
  Layer.provide(LibraryMigrationBootLive),
  Layer.provide(RankBackfillLive),
  Layer.provide(TicketActivityRecoveryLive),
  Layer.provide(SlackRuntimeLive),
  Layer.provide(EverhourRuntimeLive),
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const ReconcilerLive = Layer.mergeAll(
  TicketIndexReconcilerLive,
  DocIndexRebuildLive
).pipe(
  Layer.provide(RankBackfillLive),
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const ReaperLive = AttachmentReaperLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const ImportRetentionLive = ProjectImports.ProjectImportRetentionLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const GitSweepLive = GitStateSweepLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const FeedbackDispatchLive = FeedbackDispatcherLive.pipe(
  Layer.provide(BackendHttpServicesLive),
  Layer.provide(BackendInfrastructureLive)
)

const OtlpSerializationLive = Layer.unwrap(
  Effect.gen(function* () {
    const protocol = yield* Config.String(
      "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL"
    ).pipe(
      Config.orElse(() => Config.String("OTEL_EXPORTER_OTLP_PROTOCOL")),
      Config.withDefault("http/protobuf")
    )
    return protocol === "http/json"
      ? // @effect-diagnostics-next-line unstableApiUsage:off
        OtlpSerialization.layerJson
      : // @effect-diagnostics-next-line unstableApiUsage:off
        OtlpSerialization.layerProtobuf
  })
)

// @effect-diagnostics-next-line unstableApiUsage:off
const TracingLive = OtlpTracer.layerFromConfig({
  resource: { serviceName: "projectproject-backend" }
}).pipe(
  Layer.provide(OtlpSerializationLive),
  Layer.provide(FetchHttpClient.layer)
)

const untracedPrefixes = [
  "/api/auth/",
  "/.well-known/",
  "/api/integrations/",
  "/assets/"
]

const TracerDisabledLive = Layer.succeed(HttpMiddleware.TracerDisabledWhen)(
  (request) => untracedPrefixes.some((prefix) => request.url.startsWith(prefix))
)

const AppLive = Layer.mergeAll(
  ServerLive,
  ReconcilerLive,
  ReaperLive,
  ImportRetentionLive,
  FeedbackDispatchLive,
  GitSweepLive
).pipe(Layer.provide(Layer.mergeAll(TracingLive, TracerDisabledLive)))

export const serve = async () => {
  const BunHttpServer = await import("@effect/platform-bun/BunHttpServer")
  const BunRuntime = await import("@effect/platform-bun/BunRuntime")
  BunRuntime.runMain(
    Layer.launch(
      AppLive.pipe(
        Layer.provide(
          Layer.unwrap(
            Effect.gen(function* () {
              const port = yield* Config.Port("PORT").pipe(
                Config.withDefault(3000)
              )
              const hostname = yield* Config.String("HOST").pipe(
                Config.withDefault("0.0.0.0")
              )
              return BunHttpServer.layer({
                port,
                hostname,
                idleTimeout: 40,
                websocket: {
                  backpressureLimit: DOC_ROOM_BACKLOG_BYTES,
                  closeOnBackpressureLimit: true,
                  maxPayloadLength: DOC_ROOM_MESSAGE_MAX_BYTES,
                  highWaterMark: DOC_ROOM_MESSAGE_MAX_BYTES
                },
                maxRequestBodySize: PROJECT_IMPORT_MAX_BYTES
              })
            })
          )
        )
      )
    )
  )
}

// Only boot the real server when this file is the entry point. When tests
// import { ApiLive } from this module, `import.meta.main` is false and we
// skip the bind. (Bun-specific — Node has no equivalent built-in, but we're
// running on Bun.) The app image starts it through `scripts/bin.ts` instead.
if (import.meta.main) await serve()
