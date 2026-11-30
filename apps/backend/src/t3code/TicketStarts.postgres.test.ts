// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import { T3CodeHost } from "@pp/integration-t3code/Host"
import { T3CodeLauncher, type LaunchInput } from "@pp/integration-t3code/Launch"
import { T3CodeLaunchSettings } from "@pp/integration-t3code/LaunchSettings"
import { TicketActivity } from "@pp/server-core/activity/TicketActivity"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import { makeTicketDocument } from "@pp/server-core/tickets/testing"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import {
  ActivityActor,
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  ProjectScope,
  T3CodeProjectNotChosen,
  type TicketActivityChange,
  TypeKey
} from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Client } from "pg"
import { describe, expect } from "vitest"

import * as TicketStarts from "./TicketStarts"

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

type Fake = Readonly<{
  launches: Array<LaunchInput>
  recorded: Array<TicketActivityChange>
  held: Array<string>
  heldWhileRecording: Array<ReadonlyArray<string>>
  launchFails: boolean
  docsFail: boolean
}>

const fake = (overrides: Partial<Fake> = {}) =>
  ({
    launches: [],
    recorded: [],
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
  TicketStarts.layer.pipe(
    Layer.provide(servicesFor(state)),
    Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
    Layer.provide(BunServices.layer)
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
      record: (_orgSlug, _slug, _document, changes, _cause, write) => {
        state.recorded.push(...changes.map((entry) => entry.change))
        state.heldWhileRecording.push([...state.held])
        return write
      }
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
          ? Effect.fail(new T3CodeProjectNotChosen())
          : Effect.succeed({
              threadId: "thread-1",
              link: "https://t3.example/threads/thread-1",
              t3ProjectId: "t3-web",
              t3ProjectTitle: "web"
            })
      }
    })
  )

const start = (
  fixture: Fixture,
  state: Fake,
  clientRequestId: string,
  promptTemplate?: string
) =>
  Effect.flatMap(TicketStarts.T3CodeTicketStarts, (starts) =>
    starts.start(ticket.id, { clientRequestId, promptTemplate })
  ).pipe(
    Effect.provideService(ProjectScope, {
      userId: fixture.userId,
      organizationId: fixture.organizationId,
      orgSlug: fixture.orgSlug,
      projectId: fixture.projectId,
      slug: fixture.slug
    } as ProjectScope["Service"]),
    Effect.provideService(ActivityActor, ActivityActor.user(fixture.userId)),
    Effect.provide(servicesLayer(state))
  )

const storedStarts = (fixture: Fixture) =>
  withClient((client) =>
    client.query<{ thread_id: string; ticket_id: string }>(
      `select thread_id, ticket_id from t3code_ticket_start where user_id = $1`,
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
          t3ProjectTitle: "web"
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
            kind: "t3code_started",
            threadId: "thread-1",
            link: "https://t3.example/threads/thread-1",
            t3Project: "web"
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
      expect(error._tag).toBe("T3CodeProjectNotChosen")
      expect(state.recorded).toEqual([])
      expect(yield* storedStarts(fixture)).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("forgets the start when its activity can't be recorded", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const state = fake({ docsFail: true })
      const exit = yield* start(fixture, state, "request-1").pipe(Effect.exit)
      expect(exit._tag).toBe("Failure")
      // Gone, so a retry records it (T3 Code returns the same thread).
      expect(yield* storedStarts(fixture)).toEqual([])
    }).pipe(Effect.scoped)
  )
})
