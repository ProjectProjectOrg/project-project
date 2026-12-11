// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import {
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  type PersonalT3Code,
  T3CodeError,
  type T3CodeLaunchSettings as LaunchSettingsDto,
  type T3CodeModelSelection,
  type T3CodeProject,
  type T3CodeRuntimeMode
} from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Schema from "effect/Schema"
import { Client } from "pg"
import { describe, expect } from "vitest"

import { T3CodeConnections } from "./Connections"
import { T3CodeLauncher, layer as launchLayer } from "./Launch"
import { T3CodeLaunchSettings } from "./LaunchSettings"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
if (databaseUrl) {
  const url = new URL(databaseUrl)
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/projectproject_effect_v4_")
  ) {
    throw new Error("Test requires an isolated local database")
  }
  process.env.DATABASE_URL = databaseUrl
}

const withClient = <A>(use: (client: Client) => Promise<A>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      return await use(client)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

const unexpected = (name: string) => () =>
  Effect.die(new Error(`unexpected ${name} call`))

const connectedProfile = {
  connected: true,
  status: "active",
  reconnectReason: null,
  mcpUrl: "https://t3.example/mcp",
  environmentId: "env-1",
  environmentLabel: "Laptop",
  canStartThreads: true,
  connectedAt: null,
  expiresAt: null,
  lastVerifiedAt: null,
  lastCheckError: null
} satisfies PersonalT3Code

const defaultSettings = {
  promptTemplate: null,
  defaultPromptTemplate: DEFAULT_T3CODE_PROMPT_TEMPLATE,
  modelSelection: null,
  runtimeMode: null,
  workspace: "worktree"
} satisfies LaunchSettingsDto

type Fake = Readonly<{
  profile: PersonalT3Code
  settings: LaunchSettingsDto
  t3Projects: ReadonlyArray<T3CodeProject>
  offered: Readonly<Record<string, ReadonlyArray<T3CodeModelSelection>>>
  approved: T3CodeRuntimeMode | null
  refusal?: string
}>

type Call = Readonly<{
  name: string
  args: Readonly<Record<string, Schema.Json>>
}>

const seed = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    organizationId: `t3-org-${suffix}`,
    projectId: randomUUID(),
    userId: `t3-member-${suffix}`,
    linkId: randomUUID()
  }
  yield* withClient(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, $1, $2, now(), now())`,
      [fixture.userId, `${fixture.userId}@example.com`]
    )
    await client.query(
      `insert into organization (id, name, slug, created_at)
         values ($1, 'T3', $2, now())`,
      [fixture.organizationId, `t3-${suffix}`]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at, published_at)
         values ($1, $2, $3, 'T', 'Website', 'folder', 'blue', $4, now(), now())`,
      [
        fixture.projectId,
        `t3-${suffix}`,
        fixture.organizationId,
        fixture.userId
      ]
    )
  })
  yield* Effect.addFinalizer(() =>
    withClient(async (client) => {
      await client.query("delete from organization where id = $1", [
        fixture.organizationId
      ])
      await client.query(`delete from "user" where id = $1`, [fixture.userId])
    })
  )
  return fixture
})

type Fixture = Effect.Success<typeof seed>

const connectRepository = (fixture: Fixture, owner: string, name: string) =>
  withClient(async (client) => {
    const integration = await client.query<{ id: string }>(
      `insert into organization_integration (organization_id, provider, status)
         values ($1, 'github', 'active') returning id`,
      [fixture.organizationId]
    )
    await client.query(
      `insert into project_integration_link
           (id, project_id, organization_id, organization_integration_id, provider, status)
         values ($1, $2, $3, $4, 'github', 'active')`,
      [
        fixture.linkId,
        fixture.projectId,
        fixture.organizationId,
        integration.rows[0].id
      ]
    )
    await client.query(
      `insert into project_github_repository
           (project_integration_link_id, organization_id, status, repo_id, repo_owner, repo_name, default_branch)
         values ($1, $2, 'active', 'repo-1', $3, $4, 'main')`,
      [fixture.linkId, fixture.organizationId, owner, name]
    )
  })

const chooseProject = (
  fixture: Fixture,
  id: string,
  title: string,
  environmentId = "env-1"
) =>
  withClient((client) =>
    client.query(
      `insert into user_t3code_project_link (user_id, project_id, t3_environment_id, t3_project_id, t3_project_title)
         values ($1, $2, $3, $4, $5)`,
      [fixture.userId, fixture.projectId, environmentId, id, title]
    )
  )

const launcherLayer = (fake: Fake, calls: Array<Call>) =>
  launchLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          T3CodeConnections,
          T3CodeConnections.of({
            getProfile: () => Effect.succeed(fake.profile),
            callTool: (_userId, name, args) => {
              calls.push({ name, args })
              if (fake.refusal !== undefined)
                return Effect.fail(
                  new T3CodeError({
                    reason: "t3code_tool_failed",
                    detail: fake.refusal
                  })
                )
              return Effect.succeed({
                threadId: "thread-1",
                link: "https://t3.example/threads/thread-1",
                projectId: args.projectId ?? null
              })
            },
            beginConnect: unexpected("beginConnect"),
            completeConnect: unexpected("completeConnect"),
            checkProfile: unexpected("checkProfile"),
            disconnectProfile: unexpected("disconnectProfile")
          })
        ),
        Layer.succeed(
          T3CodeLaunchSettings,
          T3CodeLaunchSettings.of({
            get: () => Effect.succeed(fake.settings),
            available: () =>
              Effect.succeed({
                connectedEnvironmentId: "env-1",
                environments: [],
                t3Projects: fake.t3Projects
              }),
            update: unexpected("update"),
            capabilities: (_userId, environmentId) =>
              Effect.succeed({
                approvedRuntimeMode: fake.approved,
                providers: (fake.offered[environmentId ?? ""] ?? []).map(
                  (offer) => ({
                    instanceId: offer.instanceId,
                    driverKind: null,
                    name: offer.instanceId,
                    runtimeModes: null,
                    models: [
                      {
                        id: offer.model,
                        label: null,
                        favorite: false,
                        options: []
                      }
                    ]
                  })
                )
              }),
            orgProjects: unexpected("orgProjects"),
            setProject: unexpected("setProject")
          })
        )
      )
    ),
    Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
    Layer.provide(BunServices.layer)
  )

const input = (fixture: Fixture) => ({
  projectId: fixture.projectId,
  clientRequestId: "request-1",
  title: "T-1: Fix the login redirect",
  message: "Work on T-1",
  branch: "fix/T-1-fix-the-login-redirect",
  baseRef: "origin/main"
})

const launch = (fixture: Fixture, fake: Fake, calls: Array<Call>) =>
  Effect.flatMap(T3CodeLauncher, (launcher) =>
    launcher.launch(fixture.userId, input(fixture))
  ).pipe(Effect.provide(launcherLayer(fake, calls)))

const opus = { instanceId: "claude", model: "opus", options: {} }
const gpt = { instanceId: "codex", model: "gpt-6", options: {} }

const base = {
  profile: connectedProfile,
  settings: defaultSettings,
  t3Projects: [],
  offered: { "env-1": [opus, gpt] },
  approved: "full-access"
} satisfies Fake

describe.skipIf(!databaseUrl)("T3 Code launch", () => {
  it.live("starts a worktree thread in the chosen project", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      yield* chooseProject(fixture, "t3-web", "web")
      const calls: Array<Call> = []
      const thread = yield* launch(
        fixture,
        {
          ...base,
          settings: {
            ...defaultSettings,
            modelSelection: {
              instanceId: "claude",
              model: "opus",
              options: { effort: "high" }
            },
            runtimeMode: "full-access"
          }
        },
        calls
      )
      expect(thread).toEqual({
        threadId: "thread-1",
        link: "https://t3.example/threads/thread-1",
        t3Project: { environmentId: "env-1", id: "t3-web", title: "web" },
        modelSelection: {
          instanceId: "claude",
          model: "opus",
          options: { effort: "high" }
        }
      })
      expect(calls).toEqual([
        {
          name: "t3_thread_launch",
          args: {
            environmentId: "env-1",
            projectId: "t3-web",
            title: "T-1: Fix the login redirect",
            message: "Work on T-1",
            clientRequestId: "request-1",
            workspaceStrategy: {
              type: "worktree",
              baseRef: "origin/main",
              branch: "fix/T-1-fix-the-login-redirect",
              startFromOrigin: true
            },
            modelSelection: {
              instanceId: "claude",
              model: "opus",
              options: { effort: "high" }
            },
            runtimeMode: "full-access"
          }
        }
      ])
    }).pipe(Effect.scoped)
  )

  it.live(
    "leaves the model and modes to T3 Code and uses the checkout when asked",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* chooseProject(fixture, "t3-web", "web")
        const calls: Array<Call> = []
        yield* launch(
          fixture,
          { ...base, settings: { ...defaultSettings, workspace: "root" } },
          calls
        )
        expect(calls[0]?.args).toEqual({
          environmentId: "env-1",
          projectId: "t3-web",
          title: "T-1: Fix the login redirect",
          message: "Work on T-1",
          clientRequestId: "request-1",
          workspaceStrategy: { type: "root" }
        })
      }).pipe(Effect.scoped)
  )

  it.live(
    "leaves out a mode broader than the member approved, so it runs at theirs",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* chooseProject(fixture, "t3-web", "web")
        const calls: Array<Call> = []
        const launchWith = (
          runtimeMode: T3CodeRuntimeMode,
          approved: T3CodeRuntimeMode
        ) =>
          launch(
            fixture,
            {
              ...base,
              approved,
              settings: { ...defaultSettings, runtimeMode }
            },
            calls
          )
        yield* launchWith("full-access", "approval-required")
        yield* launchWith("auto-accept-edits", "auto")
        expect(calls.map((call) => call.args.runtimeMode)).toEqual([
          undefined,
          "auto-accept-edits"
        ])
      }).pipe(Effect.scoped)
  )

  it.live(
    "uses this start's project, model and working copy over the settings",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* chooseProject(fixture, "t3-web", "web")
        const calls: Array<Call> = []
        const thread = yield* Effect.flatMap(T3CodeLauncher, (launcher) =>
          launcher.launch(fixture.userId, {
            ...input(fixture),
            t3Project: { environmentId: "env-1", id: "t3-api", title: "api" },
            modelSelection: {
              instanceId: "codex",
              model: "gpt-6",
              options: {}
            },
            workspace: "root"
          })
        ).pipe(Effect.provide(launcherLayer(base, calls)))
        expect(thread.t3Project.title).toBe("api")
        expect(calls[0]?.args).toMatchObject({
          projectId: "t3-api",
          modelSelection: { instanceId: "codex", model: "gpt-6" },
          workspaceStrategy: { type: "root" }
        })
      }).pipe(Effect.scoped)
  )

  it.live(
    "starts on the chosen project's machine with a model that machine offers",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* chooseProject(fixture, "t3-web", "web", "env-2")
        const calls: Array<Call> = []
        const launchWith = (modelSelection: T3CodeModelSelection) =>
          launch(
            fixture,
            {
              ...base,
              settings: { ...defaultSettings, modelSelection },
              offered: { "env-1": [opus, gpt], "env-2": [opus] }
            },
            calls
          )
        const thread = yield* launchWith(gpt)
        yield* launchWith(opus)
        expect(thread.t3Project.environmentId).toBe("env-2")
        expect(thread.modelSelection).toBeNull()
        expect(
          calls.map((call) => [
            call.args.environmentId,
            call.args.modelSelection
          ])
        ).toEqual([
          ["env-2", undefined],
          ["env-2", opus]
        ])
      }).pipe(Effect.scoped)
  )

  it.live("uses the project whose repository matches when none is chosen", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      yield* connectRepository(fixture, "Acme", "Web")
      const calls: Array<Call> = []
      const thread = yield* launch(
        fixture,
        {
          ...base,
          t3Projects: [
            {
              environmentId: "env-1",
              id: "t3-api",
              title: "api",
              repository: "github.com/acme/api",
              faviconPath: null
            },
            {
              environmentId: "env-1",
              id: "t3-web",
              title: "web",
              repository: "github.com/acme/web",
              faviconPath: null
            }
          ]
        },
        calls
      )
      expect(thread.t3Project.id).toBe("t3-web")
      expect(calls[0]?.args.projectId).toBe("t3-web")
    }).pipe(Effect.scoped)
  )

  it.live("asks for a model only when T3 Code has no default to use", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      yield* chooseProject(fixture, "t3-web", "web")
      const failure = (fake: Fake) =>
        launch(fixture, fake, []).pipe(
          Effect.flip,
          Effect.map((error) => error._tag)
        )
      const noDefault =
        "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models."
      expect(yield* failure({ ...base, refusal: noDefault })).toBe(
        "T3CodeModelRequired"
      )
      expect(
        yield* failure({
          ...base,
          settings: {
            ...defaultSettings,
            modelSelection: { instanceId: "claude", model: "opus", options: {} }
          },
          refusal: noDefault
        })
      ).toBe("T3CodeError")
      expect(
        yield* failure({ ...base, refusal: "Project t3-web was not found." })
      ).toBe("T3CodeError")
    }).pipe(Effect.scoped)
  )

  it.live("says why a start can't happen, before calling T3 Code", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const calls: Array<Call> = []
      const failure = (fake: Fake) =>
        launch(fixture, fake, calls).pipe(
          Effect.flip,
          Effect.map((error) => error._tag)
        )
      expect(
        yield* failure({
          ...base,
          profile: { ...connectedProfile, connected: false }
        })
      ).toBe("T3CodeNotConnected")
      expect(
        yield* failure({
          ...base,
          profile: { ...connectedProfile, reconnectReason: "expired" }
        })
      ).toBe("T3CodeReconnectRequired")
      expect(
        yield* failure({
          ...base,
          profile: { ...connectedProfile, canStartThreads: false }
        })
      ).toBe("T3CodeCannotStartThreads")
      expect(yield* failure(base)).toBe("T3CodeProjectNotChosen")
      expect(calls).toEqual([])
    }).pipe(Effect.scoped)
  )
})
