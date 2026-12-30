// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import {
  EverhourError,
  EverhourProjectAccessDenied,
  ProjectScope,
  TicketId
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { Client } from "pg"
import { describe, expect } from "vitest"

import { EverhourApiKeys } from "./ApiKeys"
import * as EverhourClient from "./Client"
import { EVERHOUR_EVENTS, EverhourEvents } from "./Events"
import { EverhourHost } from "./Host"
import * as Integrations from "./Integrations"
import * as TimeTracking from "./TimeTracking"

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

type FakeEverhour = Readonly<{
  service: EverhourClient.Everhour["Service"]
  project: { users: Array<string> }
  assignedWith: Array<string>
  settings: {
    team: ReadonlyArray<string>
    assignDelay: Duration.Input
  }
  sections: Array<string>
  projectReads: { count: number }
  hooks: { beforeProjectRead: () => Effect.Effect<void, EverhourError> }
}>

const userOf = (apiKey: string) => apiKey.replace(/^key-/, "")

const fakeEverhour = (users: ReadonlyArray<string>) => {
  const project = { users: [...users] }
  const assignedWith: Array<string> = []
  const settings: FakeEverhour["settings"] = {
    team: [],
    assignDelay: 0
  }
  const sections: Array<string> = []
  const projectReads = { count: 0 }
  const hooks: FakeEverhour["hooks"] = { beforeProjectRead: () => Effect.void }
  const records = new Map<string, EverhourClient.EverhourTimeRecord>()
  let nextEntry = 1000
  const remote = () =>
    ({
      id: "ev:project",
      name: "Website",
      type: "board",
      users: [...project.users]
    }) satisfies EverhourClient.EverhourProject
  const service: EverhourClient.Everhour["Service"] = {
    getCurrentUser: unexpected("getCurrentUser"),
    getProject: () =>
      Effect.suspend(() => {
        projectReads.count++
        return hooks.beforeProjectRead()
      }).pipe(Effect.as(remote())),
    teamUserIds: () => Effect.sync(() => settings.team),
    createProject: () => Effect.sync(remote),
    updateProject: () => Effect.succeed(remote()),
    assignProjectUsers: (apiKey, _projectId, next) =>
      Effect.sleep(settings.assignDelay).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assignedWith.push(apiKey)
            project.users = [...next]
            return remote()
          })
        )
      ),
    createSection: (_apiKey, _projectId, input) =>
      Effect.sync(() => {
        sections.push(input.name)
        return { id: `section-${input.name}`, ...input }
      }),
    updateSection: (_apiKey, id, input) => Effect.succeed({ id, ...input }),
    createTask: (_apiKey, _projectId, payload) =>
      Effect.succeed({ id: `task-${payload.name}`, ...payload }),
    updateTask: (_apiKey, id, payload) => Effect.succeed({ id, ...payload }),
    startTimer: unexpected("startTimer"),
    currentTimer: () =>
      Effect.succeed({
        id: null,
        status: "stopped",
        taskId: null,
        userId: null,
        startedAt: null
      }),
    stopTimer: unexpected("stopTimer"),
    addTime: (apiKey, input) =>
      Effect.suspend(() => {
        const user = userOf(apiKey)
        if (!project.users.includes(user))
          return Effect.fail(new EverhourProjectAccessDenied())
        const key = `${user}:${input.date}:${input.task}`
        const existing = records.get(key)
        const record: EverhourClient.EverhourTimeRecord = {
          id: existing?.id ?? `record-${records.size + 1}`,
          taskId: input.task,
          userId: user,
          seconds: (existing?.seconds ?? 0) + input.time,
          date: input.date,
          comment: input.comment ?? null,
          history: [
            ...(existing?.history ?? []),
            { id: String(nextEntry++), seconds: input.time }
          ]
        }
        records.set(key, record)
        return Effect.succeed(record)
      }),
    createWebhook: () => Effect.succeed({ id: "hook-1" }),
    deleteWebhook: unexpected("deleteWebhook")
  }
  return {
    service,
    project,
    assignedWith,
    settings,
    sections,
    projectReads,
    hooks
  }
}

const seed = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    organizationId: `everhour-org-${suffix}`,
    orgSlug: `everhour-${suffix}`,
    slug: `everhour-${suffix}`,
    projectId: randomUUID(),
    manager: `everhour-manager-${suffix}`,
    developer: `everhour-developer-${suffix}`,
    newcomer: `everhour-newcomer-${suffix}`,
    linkId: randomUUID()
  }
  const people = [fixture.manager, fixture.developer, fixture.newcomer]
  yield* withClient(async (client) => {
    for (const id of people)
      await client.query(
        `insert into "user" (id, name, email, created_at, updated_at)
           values ($1, $1, $2, now(), now())`,
        [id, `${id}@example.com`]
      )
    await client.query(
      `insert into organization (id, name, slug, created_at)
         values ($1, 'Everhour', $2, now())`,
      [fixture.organizationId, fixture.orgSlug]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at, published_at)
         values ($1, $2, $3, 'T', 'Website', 'folder', 'blue', $4, now(), now())`,
      [fixture.projectId, fixture.slug, fixture.organizationId, fixture.manager]
    )
    for (const id of people)
      await client.query(
        `insert into user_everhour_integration
             (user_id, encrypted_api_key, api_key_nonce, api_key_tag, everhour_user_id)
           values ($1, $2, 'nonce', 'tag', $1)`,
        [id, `key-${id}`]
      )
    const integration = await client.query<{ id: string }>(
      `insert into organization_integration (organization_id, provider, status)
         values ($1, 'everhour', 'active') returning id`,
      [fixture.organizationId]
    )
    await client.query(
      `insert into project_integration_link
           (id, project_id, organization_id, organization_integration_id, provider, status)
         values ($1, $2, $3, $4, 'everhour', 'active')`,
      [
        fixture.linkId,
        fixture.projectId,
        fixture.organizationId,
        integration.rows[0].id
      ]
    )
    await client.query(
      `insert into project_everhour_integration
           (project_integration_link_id, organization_id, status, everhour_project_id,
            everhour_project_name, last_sync_actor_user_id)
         values ($1, $2, 'active', 'ev:project', 'Website', $3)`,
      [fixture.linkId, fixture.organizationId, fixture.manager]
    )
    await client.query(
      `insert into everhour_work_type_task_link
           (project_integration_link_id, group_id, work_type_key, everhour_task_id, name, status)
         values ($1, 'G-1', 'development', 'ev:task-dev', 'Sprint 1 — Development', 'active')`,
      [fixture.linkId]
    )
  })
  yield* Effect.addFinalizer(() =>
    withClient(async (client) => {
      await client.query("delete from organization where id = $1", [
        fixture.organizationId
      ])
      await client.query(`delete from "user" where id = any($1)`, [people])
    })
  )
  return fixture
})

type Fixture = Effect.Success<typeof seed>

const servicesLayer = (fixture: Fixture, everhour: FakeEverhour) =>
  Layer.mergeAll(
    TimeTracking.layer,
    Integrations.layer,
    EverhourEvents.layer
  ).pipe(
    Layer.provide(EverhourApiKeys.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(EverhourClient.Everhour, everhour.service),
        Layer.succeed(EverhourHost, {
          project: () =>
            Effect.succeed({
              projectId: fixture.projectId,
              organizationId: fixture.organizationId
            }),
          publishedName: () => Effect.succeed("Website"),
          projectPath: () =>
            Effect.succeed({ orgSlug: fixture.orgSlug, slug: fixture.slug }),
          memberIds: () =>
            Effect.succeed([
              fixture.manager,
              fixture.developer,
              fixture.newcomer
            ]),
          sprints: () =>
            Effect.succeed([
              {
                id: "G-1",
                name: "Sprint 1",
                completed: false,
                tickets: ["T-1", "T-2"]
              }
            ]),
          ticketTitle: (_orgSlug, _slug, id) => Effect.succeed(`Ticket ${id}`),
          timeReadableSlug: () => Effect.succeed(fixture.slug),
          seal: unexpected("seal"),
          open: (sealed) => Effect.succeed(sealed.ciphertext)
        })
      )
    ),
    Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
    Layer.provide(Layer.merge(BunServices.layer, BunCrypto.layer))
  )

const scopeFor = (fixture: Fixture, userId: string) =>
  ({
    userId,
    organizationId: fixture.organizationId,
    orgSlug: fixture.orgSlug,
    projectId: fixture.projectId,
    slug: fixture.slug,
    orgRole: "member",
    role: null,
    permissions: { grants: {}, can: () => false }
  }) satisfies ProjectScope["Service"]

const as =
  (fixture: Fixture, userId: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(ProjectScope, scopeFor(fixture, userId)))

const decodeTicketId = Schema.decodeSync(TicketId)

const logTime = (ticketId: string, seconds: number) =>
  Effect.flatMap(TimeTracking.EverhourTimeTracking, (time) =>
    time.logTime({
      ticketId: decodeTicketId(ticketId),
      workTypeKey: "development",
      seconds,
      date: "2026-10-23"
    })
  )

const ticketSeconds = (ticketId: string) =>
  Effect.flatMap(TimeTracking.EverhourTimeTracking, (time) =>
    time.ticketTimeSummary(ticketId)
  ).pipe(Effect.map((summary) => summary.totalSeconds))

const logged = (project: Fixture) =>
  Effect.gen(function* () {
    const developer = as(project, project.developer)
    yield* developer(logTime("T-1", 600))
    return yield* developer(ticketSeconds("T-1"))
  }).pipe(
    Effect.provide(servicesLayer(project, fakeEverhour([project.developer])))
  )

const sprintTime = (groupId: string) =>
  Effect.flatMap(TimeTracking.EverhourTimeTracking, (time) =>
    time.sprintTimeSummary(groupId)
  )

const recordFor = (fixture: Fixture) =>
  withClient((client) =>
    client.query<{ everhour_time_id: string }>(
      `select distinct everhour_time_id from everhour_time_attribution
         where project_integration_link_id = $1`,
      [fixture.linkId]
    )
  ).pipe(Effect.map((result) => result.rows.map((row) => row.everhour_time_id)))

const startedTimer = (fixture: Fixture) =>
  withClient((client) =>
    client.query(
      `insert into everhour_active_timer
           (everhour_user_id, user_id, project_integration_link_id, group_id,
            work_type_key, everhour_task_id, started_at)
         values ($1, $1, $2, 'G-1', 'development', 'ev:task-dev', now())`,
      [fixture.developer, fixture.linkId]
    )
  )

const startTimer = (comment: string) =>
  Effect.flatMap(TimeTracking.EverhourTimeTracking, (time) =>
    time.startTicketTimer("T-1", { workTypeKey: "development", comment })
  )

const hasTimer = (fixture: Fixture) =>
  withClient((client) =>
    client.query(
      "select 1 from everhour_active_timer where project_integration_link_id = $1",
      [fixture.linkId]
    )
  ).pipe(Effect.map((result) => result.rows.length === 1))

describe.skipIf(!databaseUrl)("Everhour time tracking", () => {
  it.live(
    "keeps two tickets apart when Everhour merges their time into one record",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager, fixture.developer])
        yield* Effect.gen(function* () {
          const developer = as(fixture, fixture.developer)
          yield* developer(logTime("T-1", 600))
          yield* developer(logTime("T-2", 300))
          expect(yield* recordFor(fixture)).toHaveLength(1)
          expect(yield* developer(ticketSeconds("T-1"))).toBe(600)
          expect(yield* developer(ticketSeconds("T-2"))).toBe(300)
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      }).pipe(Effect.scoped)
  )

  it.live("sums a sprint's logged time across its tickets, per viewer", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager, fixture.developer])
      yield* Effect.gen(function* () {
        yield* as(fixture, fixture.developer)(logTime("T-1", 600))
        yield* as(fixture, fixture.manager)(logTime("T-2", 300))
        expect(
          yield* as(fixture, fixture.developer)(sprintTime("G-1"))
        ).toEqual({ groupId: "G-1", totalSeconds: 900, userSeconds: 600 })
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
    }).pipe(Effect.scoped)
  )

  it.live(
    "adds an unassigned member with the last syncing manager's key, keeping existing users",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager, "everhour-only-user"])
        yield* Effect.gen(function* () {
          yield* as(fixture, fixture.newcomer)(logTime("T-1", 900))
          expect(everhour.assignedWith).toEqual([`key-${fixture.manager}`])
          expect(everhour.project.users).toEqual([
            fixture.manager,
            "everhour-only-user",
            fixture.newcomer
          ])
          expect(
            yield* as(fixture, fixture.newcomer)(ticketSeconds("T-1"))
          ).toBe(900)
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      }).pipe(Effect.scoped)
  )

  it.live(
    "reports the access denial when no manager has synced the project",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* withClient((client) =>
          client.query(
            `update project_everhour_integration set last_sync_actor_user_id = null
               where project_integration_link_id = $1`,
            [fixture.linkId]
          )
        )
        const everhour = fakeEverhour([fixture.manager])
        const error = yield* as(
          fixture,
          fixture.newcomer
        )(logTime("T-1", 900)).pipe(
          Effect.flip,
          Effect.provide(servicesLayer(fixture, everhour))
        )
        expect(error._tag).toBe("EverhourProjectAccessDenied")
        expect(everhour.assignedWith).toEqual([])
      }).pipe(Effect.scoped)
  )

  it.live("drops a ticket's time when the record is deleted in Everhour", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager, fixture.developer])
      yield* Effect.gen(function* () {
        const developer = as(fixture, fixture.developer)
        yield* developer(logTime("T-1", 600))
        const [recordId] = yield* recordFor(fixture)
        const time = yield* TimeTracking.EverhourTimeTracking
        yield* time.applyWebhookTimeEvent(fixture.linkId, {
          id: recordId,
          taskId: "ev:task-dev",
          userId: fixture.developer,
          seconds: 0,
          date: "2026-10-23",
          comment: null,
          history: [
            { id: "1000", seconds: 600 },
            { id: "5000", seconds: -600 }
          ]
        })
        expect(yield* developer(ticketSeconds("T-1"))).toBe(0)
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
    }).pipe(Effect.scoped)
  )

  it.live("ignores a webhook that names another project's time", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const other = yield* seed
      const everhour = fakeEverhour([fixture.manager, fixture.developer])
      yield* Effect.gen(function* () {
        const developer = as(fixture, fixture.developer)
        yield* developer(logTime("T-1", 600))
        const [recordId] = yield* recordFor(fixture)
        yield* startedTimer(fixture)
        const time = yield* TimeTracking.EverhourTimeTracking
        const forged = {
          id: recordId,
          taskId: "ev:other",
          userId: fixture.developer,
          seconds: 9000,
          date: "2026-10-23",
          comment: null,
          history: [{ id: "5000", seconds: 9000 }]
        }
        yield* time.applyWebhookTimeEvent(other.linkId, forged)
        yield* time.applyWebhookTimeEvent(other.linkId, {
          ...forged,
          taskId: "ev:task-dev"
        })
        yield* time.applyWebhookTimeEvent(other.linkId, {
          ...forged,
          seconds: 0
        })
        expect(yield* developer(sprintTime("G-1"))).toEqual({
          groupId: "G-1",
          totalSeconds: 600,
          userSeconds: 600
        })
        expect(yield* hasTimer(fixture)).toBe(true)
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
    }).pipe(Effect.scoped)
  )

  it.live(
    "keeps the running timer when Everhour reports time it already knows",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.developer])
        yield* Effect.gen(function* () {
          const developer = as(fixture, fixture.developer)
          yield* developer(logTime("T-1", 600))
          const [recordId] = yield* recordFor(fixture)
          yield* startedTimer(fixture)
          const time = yield* TimeTracking.EverhourTimeTracking
          const reported = {
            id: recordId,
            taskId: "ev:task-dev",
            userId: fixture.developer,
            seconds: 600,
            date: "2026-10-23",
            comment: null,
            history: [{ id: "1000", seconds: 600 }]
          }
          yield* time.applyWebhookTimeEvent(fixture.linkId, reported)
          expect(yield* hasTimer(fixture)).toBe(true)
          yield* time.applyWebhookTimeEvent(fixture.linkId, {
            ...reported,
            seconds: 900,
            history: [...reported.history, { id: "5000", seconds: 300 }]
          })
          expect(yield* hasTimer(fixture)).toBe(false)
          expect((yield* developer(sprintTime("G-1")))?.totalSeconds).toBe(900)
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      }).pipe(Effect.scoped)
  )

  it.live.each([
    {
      name: "keeps the running timer when time is added by hand in Everhour",
      runningId: "timer-1",
      kept: true,
      onTicket: 0
    },
    {
      name: "credits the ticket when its timer was restarted in Everhour",
      runningId: "timer-2",
      kept: false,
      onTicket: 300
    }
  ])("$name", ({ runningId, kept, onTicket }) =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const fake = fakeEverhour([fixture.developer])
      const everhour = {
        ...fake,
        service: {
          ...fake.service,
          currentTimer: () =>
            Effect.succeed({
              id: runningId,
              status: "active" as const,
              taskId: "ev:task-dev",
              userId: fixture.developer,
              startedAt: null
            })
        }
      }
      yield* Effect.gen(function* () {
        const developer = as(fixture, fixture.developer)
        yield* startedTimer(fixture)
        yield* withClient((client) =>
          client.query(
            "update everhour_active_timer set ticket_id = 'T-1', everhour_timer_id = 'timer-1' where project_integration_link_id = $1",
            [fixture.linkId]
          )
        )
        const time = yield* TimeTracking.EverhourTimeTracking
        yield* time.applyWebhookTimeEvent(fixture.linkId, {
          id: "record-by-hand",
          taskId: "ev:task-dev",
          userId: fixture.developer,
          seconds: 300,
          date: "2026-10-23",
          comment: null,
          history: [{ id: "5000", seconds: 300 }]
        })
        expect(yield* hasTimer(fixture)).toBe(kept)
        expect(yield* developer(ticketSeconds("T-1"))).toBe(onTicket)
        expect((yield* developer(sprintTime("G-1")))?.totalSeconds).toBe(300)
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
    }).pipe(Effect.scoped)
  )

  it.live("starts a new timer when the note is different", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const fake = fakeEverhour([fixture.developer])
      const everhour = {
        ...fake,
        service: {
          ...fake.service,
          startTimer: (
            _apiKey: string,
            { comment }: Parameters<FakeEverhour["service"]["startTimer"]>[1]
          ) =>
            Effect.sync(() => {
              notes = [...notes, comment]
              return {
                id: "timer",
                status: "active" as const,
                taskId: null,
                userId: null,
                startedAt: null
              }
            }),
          stopTimer: () => Effect.succeed(null)
        }
      }
      let notes: ReadonlyArray<string | undefined> = []
      yield* Effect.gen(function* () {
        const developer = as(fixture, fixture.developer)
        yield* developer(startTimer("planning"))
        yield* developer(startTimer("pairing"))
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      expect(notes).toEqual([
        "T-1 — Ticket T-1 — planning",
        "T-1 — Ticket T-1 — pairing"
      ])
    }).pipe(Effect.scoped)
  )

  it.live("logs time when another project already holds its entry ID", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const other = yield* seed
      expect(yield* logged(other)).toBe(600)
      expect(yield* logged(fixture)).toBe(600)
    }).pipe(Effect.scoped)
  )

  it.live(
    "keeps time added in Everhour off the ticket it was not logged against",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager, fixture.developer])
        yield* Effect.gen(function* () {
          const developer = as(fixture, fixture.developer)
          yield* developer(logTime("T-1", 600))
          const [recordId] = yield* recordFor(fixture)
          const time = yield* TimeTracking.EverhourTimeTracking
          yield* time.applyWebhookTimeEvent(fixture.linkId, {
            id: recordId,
            taskId: "ev:task-dev",
            userId: fixture.developer,
            seconds: 1800,
            date: "2026-10-23",
            comment: null,
            history: [
              { id: "1000", seconds: 600 },
              { id: "5000", seconds: 1200 }
            ]
          })
          expect(yield* developer(ticketSeconds("T-1"))).toBe(600)
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      }).pipe(Effect.scoped)
  )

  it.live(
    "lets PP's own write take over an entry the webhook recorded first",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager, fixture.developer])
        yield* Effect.gen(function* () {
          const developer = as(fixture, fixture.developer)
          yield* developer(logTime("T-1", 600))
          const [recordId] = yield* recordFor(fixture)
          const time = yield* TimeTracking.EverhourTimeTracking
          yield* time.applyWebhookTimeEvent(fixture.linkId, {
            id: recordId,
            taskId: "ev:task-dev",
            userId: fixture.developer,
            seconds: 900,
            date: "2026-10-23",
            comment: null,
            history: [
              { id: "1000", seconds: 600 },
              { id: "1001", seconds: 300 }
            ]
          })
          yield* developer(logTime("T-2", 300))
          expect(yield* developer(ticketSeconds("T-1"))).toBe(600)
          expect(yield* developer(ticketSeconds("T-2"))).toBe(300)
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      }).pipe(Effect.scoped)
  )

  it.live(
    "lets both requests through when one member is assigned twice at once",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager])
        everhour.settings.assignDelay = "100 millis"
        yield* Effect.all(
          [
            as(fixture, fixture.newcomer)(logTime("T-1", 600)),
            as(fixture, fixture.newcomer)(logTime("T-2", 300))
          ],
          { concurrency: "unbounded" }
        ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
        expect(everhour.assignedWith).toHaveLength(1)
        expect(everhour.project.users).toEqual([
          fixture.manager,
          fixture.newcomer
        ])
      }).pipe(Effect.scoped)
  )

  it.live("keeps both members when two of them are assigned at once", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.settings.assignDelay = "100 millis"
      yield* Effect.all(
        [
          as(fixture, fixture.developer)(logTime("T-1", 600)),
          as(fixture, fixture.newcomer)(logTime("T-2", 300))
        ],
        { concurrency: "unbounded" }
      ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      expect(everhour.project.users.toSorted()).toEqual(
        [fixture.manager, fixture.developer, fixture.newcomer].toSorted()
      )
    }).pipe(Effect.scoped)
  )
})

describe.skipIf(!databaseUrl)("Everhour project sync", () => {
  it.live(
    "assigns project members who connected Everhour without removing anyone",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        yield* withClient((client) =>
          client.query(
            "delete from user_everhour_integration where user_id = $1",
            [fixture.newcomer]
          )
        )
        const everhour = fakeEverhour([fixture.manager, "everhour-only-user"])
        everhour.settings.team = [
          fixture.manager,
          fixture.developer,
          "everhour-only-user"
        ]
        yield* as(
          fixture,
          fixture.manager
        )(
          Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
            integrations.syncProject()
          )
        ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
        expect(everhour.assignedWith).toEqual([`key-${fixture.manager}`])
        expect(everhour.project.users).toEqual([
          fixture.manager,
          "everhour-only-user",
          fixture.developer
        ])
      }).pipe(Effect.scoped)
  )

  it.live("leaves members of another Everhour team out of the project", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.settings.team = [fixture.manager]
      yield* as(
        fixture,
        fixture.manager
      )(
        Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
          integrations.syncProject()
        )
      ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      expect(everhour.assignedWith).toEqual([])
      expect(everhour.project.users).toEqual([fixture.manager])
    }).pipe(Effect.scoped)
  )

  it.live(
    "keeps the last successful manager when another manager's sync fails",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager])
        everhour.hooks.beforeProjectRead = () =>
          Effect.fail(new EverhourError({ message: "Everhour is down" }))
        yield* as(
          fixture,
          fixture.developer
        )(
          Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
            integrations.syncProject()
          )
        ).pipe(Effect.flip, Effect.provide(servicesLayer(fixture, everhour)))
        const [row] = yield* withClient((client) =>
          client.query<{
            last_sync_actor_user_id: string | null
            last_sync_status: string
          }>(
            `select last_sync_actor_user_id, last_sync_status from project_everhour_integration
             where project_integration_link_id = $1`,
            [fixture.linkId]
          )
        ).pipe(Effect.map((result) => result.rows))
        expect(row).toEqual({
          last_sync_actor_user_id: fixture.manager,
          last_sync_status: "error"
        })
      }).pipe(Effect.scoped)
  )
})

const syncState = (fixture: Fixture) =>
  withClient((client) =>
    client.query<{
      sync_requested_at: Date | null
      sync_claimed_until: Date | null
      sync_retry_at: Date | null
    }>(
      `select sync_requested_at, sync_claimed_until, sync_retry_at from project_everhour_integration
         where project_integration_link_id = $1`,
      [fixture.linkId]
    )
  ).pipe(Effect.map((result) => result.rows[0]))

const requestSync = (fixture: Fixture) =>
  withClient((client) =>
    client.query(
      `update project_everhour_integration set sync_requested_at = now()
         where project_integration_link_id = $1`,
      [fixture.linkId]
    )
  )

const syncRequested = Effect.flatMap(
  Integrations.EverhourIntegrations,
  (integrations) => integrations.syncRequested()
)

describe.skipIf(!databaseUrl)("Everhour background sync", () => {
  it.live(
    "syncs a project with the manager's key once its sprint event is consumed",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager])
        const eventId = randomUUID()
        yield* withClient((client) =>
          client.query(
            `insert into project_integration_event (id, project_integration_link_id, payload)
               values ($1, $2, $3)`,
            [
              eventId,
              fixture.linkId,
              {
                kind: "sprint_created",
                id: "G-1",
                title: "Sprint 1",
                startsAt: null
              }
            ]
          )
        )
        yield* Effect.gen(function* () {
          yield* Effect.flatMap(EverhourEvents, (events) => events.enqueue())
          yield* syncRequested
        }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
        expect(everhour.sections).toEqual(["Sprint 1"])
        expect(yield* syncState(fixture)).toEqual({
          sync_requested_at: null,
          sync_claimed_until: null,
          sync_retry_at: null
        })
        const [event] = yield* withClient((client) =>
          client.query<{ consumed_at: Date | null }>(
            "select consumed_at from project_integration_event where id = $1",
            [eventId]
          )
        ).pipe(Effect.map((result) => result.rows))
        expect(event?.consumed_at).not.toBeNull()
      }).pipe(Effect.scoped)
  )

  it.live("keeps the request and backs off when a sync fails", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.hooks.beforeProjectRead = () =>
        Effect.fail(new EverhourError({ message: "Everhour is down" }))
      yield* requestSync(fixture)
      yield* Effect.gen(function* () {
        yield* syncRequested
        yield* syncRequested
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      const state = yield* syncState(fixture)
      expect(state.sync_requested_at).not.toBeNull()
      expect(state.sync_claimed_until).toBeNull()
      expect(state.sync_retry_at).not.toBeNull()
      expect(everhour.projectReads.count).toBe(1)
    }).pipe(Effect.scoped)
  )

  it.live("syncs again when a sprint changes during a sync", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.hooks.beforeProjectRead = () =>
        withClient((client) =>
          client.query(
            `update project_everhour_integration
               set sync_requested_at = sync_requested_at + interval '1 second'
               where project_integration_link_id = $1`,
            [fixture.linkId]
          )
        ).pipe(Effect.asVoid)
      yield* requestSync(fixture)
      yield* syncRequested.pipe(
        Effect.provide(servicesLayer(fixture, everhour))
      )
      const state = yield* syncState(fixture)
      expect(state.sync_requested_at).not.toBeNull()
      expect(state.sync_claimed_until).toBeNull()
    }).pipe(Effect.scoped)
  )

  it.live("requests a sync only for projects not synced in the last hour", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      const sweep = Effect.flatMap(
        Integrations.EverhourIntegrations,
        (integrations) => integrations.requestStaleSyncs()
      ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      const syncedAgo = (interval: string) =>
        withClient((client) =>
          client.query(
            `update project_everhour_integration set last_synced_at = now() - $2::interval
               where project_integration_link_id = $1`,
            [fixture.linkId, interval]
          )
        )
      yield* syncedAgo("10 minutes")
      yield* sweep
      expect((yield* syncState(fixture)).sync_requested_at).toBeNull()
      yield* syncedAgo("2 hours")
      yield* sweep
      expect((yield* syncState(fixture)).sync_requested_at).not.toBeNull()
    }).pipe(Effect.scoped)
  )

  it.live("subscribes a newly connected project to sprint events", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      yield* withClient((client) =>
        client.query("delete from project_integration_link where id = $1", [
          fixture.linkId
        ])
      )
      const everhour = fakeEverhour([fixture.manager])
      yield* as(
        fixture,
        fixture.manager
      )(
        Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
          integrations.connectProject()
        )
      ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      const links = yield* withClient((client) =>
        client.query<{ subscribed_events: ReadonlyArray<string> }>(
          `select subscribed_events from project_integration_link
             where project_id = $1 and provider = 'everhour'`,
          [fixture.projectId]
        )
      ).pipe(Effect.map((result) => result.rows))
      expect(links).toEqual([{ subscribed_events: EVERHOUR_EVENTS }])
    }).pipe(Effect.scoped)
  )

  it.live("postpones a sync while no manager has synced the project", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      yield* withClient((client) =>
        client.query(
          `update project_everhour_integration
             set last_sync_actor_user_id = null, sync_requested_at = now()
             where project_integration_link_id = $1`,
          [fixture.linkId]
        )
      )
      yield* syncRequested.pipe(
        Effect.provide(servicesLayer(fixture, everhour))
      )
      const state = yield* syncState(fixture)
      const now = DateTime.toEpochMillis(yield* DateTime.now)
      expect(state.sync_requested_at).not.toBeNull()
      expect(state.sync_retry_at!.getTime()).toBeGreaterThan(
        now + 30 * 60 * 1000
      )
      expect(everhour.projectReads.count).toBe(0)
    }).pipe(Effect.scoped)
  )

  it.live(
    "runs a manual sync only after another sync releases the project",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const everhour = fakeEverhour([fixture.manager])
        const [{ until }] = yield* withClient((client) =>
          client.query<{ until: Date }>(
            `update project_everhour_integration
             set sync_claimed_until = now() + interval '2 seconds', sync_requested_at = now()
             where project_integration_link_id = $1
             returning sync_claimed_until as until`,
            [fixture.linkId]
          )
        ).pipe(Effect.map((result) => result.rows))
        const readAt: Array<number> = []
        everhour.hooks.beforeProjectRead = () =>
          Effect.map(DateTime.now, (now) => {
            readAt.push(DateTime.toEpochMillis(now))
          })
        yield* as(
          fixture,
          fixture.manager
        )(
          Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
            integrations.syncProject()
          )
        ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
        expect(readAt[0]).toBeGreaterThanOrEqual(until.getTime())
        expect(yield* syncState(fixture)).toEqual({
          sync_requested_at: null,
          sync_claimed_until: null,
          sync_retry_at: null
        })
      }).pipe(Effect.scoped)
  )

  it.live("lets a manual sync run after a background sync failed", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.hooks.beforeProjectRead = () =>
        Effect.fail(new EverhourError({ message: "Everhour is down" }))
      yield* requestSync(fixture)
      yield* Effect.gen(function* () {
        yield* syncRequested
        expect((yield* syncState(fixture)).sync_retry_at).not.toBeNull()
        everhour.hooks.beforeProjectRead = () => Effect.void
        yield* as(
          fixture,
          fixture.manager
        )(
          Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
            integrations.syncProject()
          )
        ).pipe(Effect.timeout("5 seconds"))
      }).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      expect(yield* syncState(fixture)).toEqual({
        sync_requested_at: null,
        sync_claimed_until: null,
        sync_retry_at: null
      })
    }).pipe(Effect.scoped)
  )

  it.live("keeps a disconnect made while a background sync runs", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      everhour.hooks.beforeProjectRead = () =>
        withClient(async (client) => {
          await client.query(
            "update project_integration_link set status = 'disconnected' where id = $1",
            [fixture.linkId]
          )
          await client.query(
            `update project_everhour_integration set status = 'disconnected'
               where project_integration_link_id = $1`,
            [fixture.linkId]
          )
        })
      yield* requestSync(fixture)
      yield* syncRequested.pipe(
        Effect.provide(servicesLayer(fixture, everhour))
      )
      const [row] = yield* withClient((client) =>
        client.query<{ link: string; integration: string }>(
          `select l.status as link, p.status as integration
             from project_integration_link l
             join project_everhour_integration p on p.project_integration_link_id = l.id
             where l.id = $1`,
          [fixture.linkId]
        )
      ).pipe(Effect.map((result) => result.rows))
      expect(row).toEqual({ link: "disconnected", integration: "disconnected" })
    }).pipe(Effect.scoped)
  )

  it.live("leaves projects that never synced out of the sweep", () =>
    Effect.gen(function* () {
      const fixture = yield* seed
      const everhour = fakeEverhour([fixture.manager])
      yield* withClient((client) =>
        client.query(
          `update project_everhour_integration
             set last_sync_actor_user_id = null, last_synced_at = null
             where project_integration_link_id = $1`,
          [fixture.linkId]
        )
      )
      yield* Effect.flatMap(Integrations.EverhourIntegrations, (integrations) =>
        integrations.requestStaleSyncs()
      ).pipe(Effect.provide(servicesLayer(fixture, everhour)))
      expect((yield* syncState(fixture)).sync_requested_at).toBeNull()
    }).pipe(Effect.scoped)
  )
})
