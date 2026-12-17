// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import { ActivityActor, ProjectScope, TicketId, TicketStatus } from "@pp/shared"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import pg from "pg"
import { describe, expect, vi } from "vitest"

import { projectScope } from "../access/testing"
import { contentHash, markdownFileContent } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import type { TicketScopedChange } from "./changes"
import * as TicketActivity from "./TicketActivity"

const { Client } = pg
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

const status = Schema.decodeUnknownSync(TicketStatus)
const ticketId = Schema.decodeUnknownSync(TicketId)

const withClient = <A>(use: (client: pg.Client) => Promise<A>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      return await use(client)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

const TestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped({
      prefix: "projectproject-ticket-activity-"
    })
    return TicketActivity.layer.pipe(
      Layer.provideMerge(
        Markdown.layer.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ PROJECTS_DIR: root })
            )
          )
        )
      ),
      Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive)))
    )
  })
).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const seedProject = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    userId: `activity-user-${suffix}`,
    organizationId: `activity-org-${suffix}`,
    orgSlug: `activity-${suffix}`,
    slug: `activity-${suffix}`,
    projectId: randomUUID()
  }
  yield* withClient(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, 'Activity User', $2, now(), now())`,
      [fixture.userId, `${fixture.userId}@example.com`]
    )
    await client.query(
      `insert into organization (id, name, slug, created_at)
         values ($1, 'Activity', $2, now())`,
      [fixture.organizationId, fixture.orgSlug]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at)
         values ($1, $2, $3, 'T', 'Activity', 'folder', 'blue', $4, now())`,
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

const outboxCount = (projectId: string) =>
  withClient((client) =>
    client.query<{ count: string }>(
      "select count(*) from ticket_activity_outbox where project_id = $1",
      [projectId]
    )
  ).pipe(Effect.map((result) => Number(result.rows[0]?.count)))

const statusMove: ReadonlyArray<TicketScopedChange> = [
  {
    ticketId: ticketId("T-1"),
    change: {
      kind: "status_changed",
      from: status("todo"),
      to: status("done")
    }
  }
]

const writeTicketFile = (orgSlug: string, slug: string, title: string) =>
  Effect.gen(function* () {
    const markdown = yield* Markdown.Markdown
    const frontmatter = { id: "T-1", title }
    const body = "Body\n"
    yield* markdown
      .createTicketFile(orgSlug, slug, "T-1", frontmatter, body)
      .pipe(Effect.catchTag("TicketIdTaken", () => Effect.void))
    yield* markdown.writeTicketFile(orgSlug, slug, "T-1", frontmatter, body)
    return markdownFileContent(frontmatter, body)
  })

const seedPendingBatch = (
  projectId: string,
  userId: string,
  hash: string,
  documentKind: "ticket" | "group" = "ticket",
  documentId = "T-1"
) =>
  withClient((client) =>
    client.query(
      `insert into ticket_activity_outbox
         (batch_id, project_id, document_kind, document_id, content_hash, rows)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        projectId,
        documentKind,
        documentId,
        hash,
        JSON.stringify([
          {
            id: randomUUID(),
            projectId,
            ticketId: "T-1",
            occurredAt: "2026-10-16T09:00:00.000Z",
            actorKind: "user",
            actorUserId: userId,
            actorClientId: null,
            actorClientName: null,
            actorSource: null,
            cause: null,
            change: { kind: "description_edited" }
          }
        ])
      ]
    )
  )

const time = <A, E, R>(label: string, e: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const t = performance.now()
    const a = yield* e
    console.log(`BENCH ${label} ${(performance.now() - t).toFixed(1)}ms`)
    return a
  })

describe.skipIf(!databaseUrl)("bench", () => {
  it.live(
    "phases",
    () =>
      Effect.gen(function* () {
        for (let i = 0; i < 5; i++) {
          yield* time(
            "whole test",
            Effect.gen(function* () {
              yield* time("layer ready", Effect.void)
              yield* time(
                "pg connect+query",
                withClient((c) => c.query("select 1"))
              )
              const project = yield* time("seedProject", seedProject)
              const activity = yield* TicketActivity.TicketActivity
              yield* time(
                "record",
                activity
                  .record(
                    project.orgSlug,
                    project.slug,
                    { kind: "ticket", id: "T-1", content: "x" },
                    statusMove,
                    null,
                    writeTicketFile(project.orgSlug, project.slug, "x")
                  )
                  .pipe(
                    Effect.provideService(
                      ActivityActor,
                      ActivityActor.user(project.userId)
                    )
                  )
              )
              yield* time(
                "page",
                activity.page(project.projectId, "T-1", null, 10, true)
              )
              yield* time("outboxCount", outboxCount(project.projectId))
            }).pipe(Effect.scoped, Effect.provide(TestLayer))
          )
        }
      }),
    60_000
  )
})
