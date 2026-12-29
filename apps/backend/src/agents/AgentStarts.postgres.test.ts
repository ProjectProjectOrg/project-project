// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { projectScope } from "@pp/core/access/testing"
import { TicketActivity } from "@pp/core/activity/TicketActivity"
import { InboxNotice } from "@pp/core/inbox/events"
import * as KeyedLock from "@pp/core/locks/KeyedLock"
import { makeTicketDocument } from "@pp/core/tickets/testing"
import * as TicketDocs from "@pp/core/tickets/TicketDocs"
import * as TicketQueries from "@pp/core/tickets/TicketQueries"
import { DbLive, PgLive } from "@pp/db"
import { T3CodeConnections } from "@pp/integration-t3code/Connections"
import { T3CodeHost } from "@pp/integration-t3code/Host"
import { T3CodeLauncher, type LaunchInput } from "@pp/integration-t3code/Launch"
import { T3CodeLaunchSettings } from "@pp/integration-t3code/LaunchSettings"
import {
  ActivityActor,
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  ProjectScope,
  T3CodeError,
  type TicketActivityChange,
  TypeKey
} from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"
import { Client } from "pg"
import { describe, expect } from "vitest"

import * as AgentStarts from "./AgentStarts"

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

const seed = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    organizationId: `t3-start-org-${suffix}`,
    orgSlug: `t3-start-${suffix}`,
    slug: `website-${suffix}`,
    projectId: randomUUID(),
    userId: `t3-start-member-${suffix}`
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
      [fixture.organizationId, fixture.orgSlug]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at, published_at)
         values ($1, $2, $3, 'T', 'Website', 'folder', 'blue', $4, now(), now())`,
      [fixture.projectId, fixture.slug, fixture.organizationId, fixture.userId]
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

const launchError = new T3CodeError({
  reason: "t3code_launch_failed",
  detail: "/Users/ann/code/repo is not a git checkout"
})

type Fake = Readonly<{
  launches: Array<LaunchInput>
  recorded: Array<TicketActivityChange>
  recordedBy: Array<ActivityActor["Service"]>
  notices: Array<InboxNotice>
  held: Array<string>
  heldWhileRecording: Array<ReadonlyArray<string>>
  launchFails: boolean
  docsFail: boolean
}>

const fake = (overrides: Partial<Fake> = {}) =>
  ({
    launches: [],
    recorded: [],
    recordedBy: [],
    notices: [],
    held: [],
    heldWhileRecording: [],
    launchFails: false,
    docsFail: false,
    ...overrides
  }) satisfies Fake

const ticket = makeTicketDetail({
  title: "Fix the login redirect",
  type: TypeKey.make("bug"),
  body: "The redirect loses the page."
})

const servicesLayer = (state: Fake) =>
  AgentStarts.layer.pipe(
    Layer.provide(servicesFor(state)),
    Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
    Layer.provide(Layer.merge(BunServices.layer, BunCrypto.layer))
  )

const servicesFor = (state: Fake) =>
  Layer.mergeAll(
    Layer.mock(T3CodeHost, {
      publicBaseUrl: "https://pp.example",
      allowLocalAddresses: false
    }),
    Layer.mock(TicketQueries.TicketQueries, {
      get: () => Effect.succeed(ticket)
    }),
    Layer.mock(TicketDocs.TicketDocs, {
      read: (_orgSlug, _slug, id) =>
        state.docsFail
          ? Effect.die(new Error("the file is gone"))
          : Effect.succeed(makeTicketDocument(id))
    }),
    Layer.mock(TicketActivity, {
      record: (
        _orgSlug,
        _slug,
        _document,
        changes,
        _cause,
        write,
        _events,
        effects
      ) =>
        Effect.gen(function* () {
          state.recorded.push(...changes.map((entry) => entry.change))
          state.recordedBy.push(yield* ActivityActor)
          state.notices.push(...(effects?.notices ?? []))
          state.heldWhileRecording.push([...state.held])
          return yield* write
        })
    }),
    Layer.mock(T3CodeConnections, {
      getProfile: () => Effect.die(new Error("not used"))
    }),
    Layer.succeed(
      KeyedLock.KeyedLock,
      KeyedLock.KeyedLock.of({
        withLock: (key, effect) =>
          Effect.sync(() => state.held.push(key)).pipe(
            Effect.andThen(effect),
            Effect.ensuring(Effect.sync(() => state.held.pop()))
          )
      })
    ),
    Layer.mock(T3CodeLaunchSettings, {
      get: () =>
        Effect.succeed({
          promptTemplate:
            "Work on {{ticket.id}} on {{branch}}.\n\n{{instructions}}",
          defaultPromptTemplate: DEFAULT_T3CODE_PROMPT_TEMPLATE,
          modelSelection: null,
          runtimeMode: null,
          workspace: "worktree"
        })
    }),
    Layer.mock(T3CodeLauncher, {
      launch: (_userId, input) => {
        state.launches.push(input)
        return state.launchFails
          ? Effect.fail(launchError)
          : Effect.succeed({
              threadId: "thread-1",
              link: "https://t3.example/threads/thread-1",
              t3Project: { environmentId: "env-1", id: "t3-web", title: "web" },
              modelSelection: opus
            })
      }
    })
  )

const opus = {
  instanceId: "claude",
  model: "opus",
  options: { effort: "high" }
}

const scopeOf = (fixture: Fixture) =>
  projectScope("member", "developer", {
    userId: fixture.userId,
    organizationId: fixture.organizationId,
    orgSlug: fixture.orgSlug,
    projectId: fixture.projectId,
    slug: fixture.slug
  })

const start = (
  fixture: Fixture,
  state: Fake,
  clientRequestId: string,
  promptTemplate?: string
) =>
  Effect.flatMap(AgentStarts.AgentStarts, (starts) =>
    starts.start(ticket.id, {
      provider: "t3code",
      clientRequestId,
      promptTemplate
    })
  ).pipe(
    Effect.provideService(ProjectScope, scopeOf(fixture)),
    Effect.provideService(ActivityActor, ActivityActor.user(fixture.userId)),
    Effect.provide(servicesLayer(state))
  )

const assign = (fixture: Fixture, state: Fake) =>
  Effect.gen(function* () {
    const starts = yield* AgentStarts.AgentStarts
    yield* starts.assignees.assigned(ticket.id)
    yield* Effect.sync(() => state.recorded.length).pipe(
      Effect.repeat({
        until: (count) => count > 0,
        schedule: Schedule.spaced("5 millis")
      }),
      Effect.timeout("2 seconds")
    )
  }).pipe(
    Effect.provideService(ProjectScope, scopeOf(fixture)),
    Effect.provide(servicesLayer(state))
  )

const listStarts = (fixture: Fixture, state: Fake, userId: string) =>
  Effect.flatMap(AgentStarts.AgentStarts, (starts) =>
    starts.list(ticket.id)
  ).pipe(
    Effect.provideService(ProjectScope, { ...scopeOf(fixture), userId }),
    Effect.provide(servicesLayer(state))
  )

const storedStarts = (fixture: Fixture) =>
  withClient((client) =>
    client.query<{ thread_id: string; ticket_id: string }>(
      `select thread_id, ticket_id from agent_start where user_id = $1`,
      [fixture.userId]
    )
  ).pipe(Effect.map((result) => result.rows))

describe.skipIf(!databaseUrl)("Starting a ticket in T3 Code", () => {
  it.live(
    "launches the filled-in prompt, stores the thread and records it",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const state = fake()
        const result = yield* start(fixture, state, "request-1")
        expect(result).toMatchObject({
          threadId: "thread-1",
          link: "https://t3.example/threads/thread-1",
          location: "web"
        })
        expect(state.launches).toEqual([
          {
            projectId: fixture.projectId,
            clientRequestId: "request-1",
            title: "T-1: Fix the login redirect",
            message: "Work on T-1 on fix/T-1-fix-the-login-redirect.",
            branch: "fix/T-1-fix-the-login-redirect",
            baseRef: "origin/HEAD"
          }
        ])
        expect(state.recorded).toEqual([
          {
            kind: "agent_started",
            provider: "t3code",
            threadId: "thread-1",
            link: "https://t3.example/threads/thread-1",
            location: "web"
          }
        ])
        expect(yield* storedStarts(fixture)).toEqual([
          { thread_id: "thread-1", ticket_id: "T-1" }
        ])
      }).pipe(Effect.scoped)
  )

  it.live("records the start while holding the ticket's write lock", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake()
      yield* start(fixture, state, "request-1")
      expect(state.heldWhileRecording).toEqual([
        [KeyedLock.LockKey.ticketWrite(fixture.orgSlug, fixture.slug, "T-1")]
      ])
    }).pipe(Effect.scoped)
  )

  it.live("launches the prompt as the member edited it for this start", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake()
      yield* start(
        fixture,
        state,
        "request-1",
        "Fix {{ticket.id}}.\n\nKeep it small."
      )
      expect(state.launches[0]?.message).toBe("Fix T-1.\n\nKeep it small.")
    }).pipe(Effect.scoped)
  )

  it.live("lists a member's own starts on the ticket with their model", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake()
      const started = yield* start(fixture, state, "request-1")
      expect(yield* listStarts(fixture, state, fixture.userId)).toEqual([
        started
      ])
      expect(started.modelSelection).toEqual(opus)
      expect(yield* listStarts(fixture, state, "someone-else")).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("returns the stored start on a retry without starting again", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake()
      const first = yield* start(fixture, state, "request-1")
      const retried = yield* start(fixture, state, "request-1")
      expect(retried).toEqual(first)
      expect(state.launches).toHaveLength(1)
      expect(state.recorded).toHaveLength(1)
    }).pipe(Effect.scoped)
  )

  it.live("leaves nothing behind when T3 Code can't start it", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake({ launchFails: true })
      const error = yield* start(fixture, state, "request-1").pipe(Effect.flip)
      expect(error._tag).toBe("T3CodeError")
      expect(state.recorded).toEqual([])
      expect(yield* storedStarts(fixture)).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("assigning starts the ticket as its owner", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake()
      yield* assign(fixture, state)
      expect(state.launches).toHaveLength(1)
      expect(state.recorded).toMatchObject([{ kind: "agent_started" }])
      expect(state.recordedBy).toEqual([ActivityActor.user(fixture.userId)])
    }).pipe(Effect.scoped)
  )

  it.live(
    "a failed start from assigning is recorded on the ticket without its detail and sent to its owner",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const state = fake({ launchFails: true })
        yield* assign(fixture, state)
        expect(state.recorded).toEqual([
          {
            kind: "agent_start_failed",
            provider: "t3code",
            owner: fixture.userId,
            error: new T3CodeError({ reason: launchError.reason })
          }
        ])
        expect(state.recordedBy).toEqual([ActivityActor.system("t3code")])
        expect(state.notices).toEqual([
          InboxNotice.agentStartFailed({
            userId: fixture.userId,
            provider: "t3code",
            error: launchError
          })
        ])
      }).pipe(Effect.scoped)
  )

  it.live("forgets the start when its activity can't be recorded", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake({ docsFail: true })
      const exit = yield* start(fixture, state, "request-1").pipe(Effect.exit)
      expect(exit._tag).toBe("Failure")
      expect(yield* storedStarts(fixture)).toEqual([])
    }).pipe(Effect.scoped)
  )
})
