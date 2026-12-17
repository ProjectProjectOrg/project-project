// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import {
  NotFound,
  ProjectScope,
  TICKET_ACTIVITY_PAGE_SIZE,
  TicketId
} from "@pp/shared"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import pg from "pg"
import { describe, expect } from "vitest"

import { projectScope } from "../access/testing"
import * as Markdown from "../markdown/Markdown"
import { makeTicketDocument } from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as Users from "../users/Users"
import * as TicketActivity from "./TicketActivity"
import * as TicketActivityFeed from "./TicketActivityFeed"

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
      prefix: "projectproject-ticket-activity-feed-"
    })
    return TicketActivityFeed.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          TicketActivity.layer.pipe(
            Layer.provide(
              Markdown.layer.pipe(
                Layer.provide(
                  ConfigProvider.layer(
                    ConfigProvider.fromUnknown({ PROJECTS_DIR: root })
                  )
                )
              )
            )
          ),
          Users.layer,
          Layer.mock(TicketDocs.TicketDocs, {
            read: (_orgSlug, _slug, id) => read(id)
          })
        )
      ),
      Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive)))
    )
  })
).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const read = (id: string) =>
  id === "T-404"
    ? Effect.fail(new NotFound())
    : Effect.succeed(makeTicketDocument(id, { createdBy: "feed-user" }))

const seedProject = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    user: `feed-user-${suffix}`,
    organizationId: `feed-org-${suffix}`,
    slug: `feed-${suffix}`,
    projectId: randomUUID()
  }
  yield* withClient(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, $1, $2, now(), now())`,
      [fixture.user, `${fixture.user}@example.com`]
    )
    await client.query(
      `insert into organization (id, name, slug, created_at)
         values ($1, 'Feed', $2, now())`,
      [fixture.organizationId, fixture.slug]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at)
         values ($1, $2, $3, 'T', 'Feed', 'folder', 'blue', $4, now())`,
      [fixture.projectId, fixture.slug, fixture.organizationId, fixture.user]
    )
    const activity = (ticket: string, count: number, kind: string) =>
      client.query(
        `insert into ticket_activity (id, project_id, ticket_id, occurred_at, actor_kind, actor_user_id, change)
           select gen_random_uuid(), $1, $2, timestamp '2026-01-01' + n * interval '1 minute', 'user', $3,
             jsonb_build_object('kind', $4::text${kind === "pr_merged" ? ", 'number', 1" : ""})
           from generate_series(1, $5) n`,
        [fixture.projectId, ticket, fixture.user, kind, count]
      )
    await activity("T-1", TICKET_ACTIVITY_PAGE_SIZE + 2, "description_edited")
    await activity("T-2", 2, "description_edited")
    await activity("T-2", 1, "pr_merged")
  })
  yield* Effect.addFinalizer(() =>
    withClient(async (client) => {
      await client.query("delete from organization where id = $1", [
        fixture.organizationId
      ])
      await client.query(`delete from "user" where id = $1`, [fixture.user])
    })
  )
  return fixture
})

describe.skipIf(!databaseUrl)("ticket activity feed", () => {
  it.live("prepareList pages each ticket as list does", () =>
    Effect.gen(function* () {
      const project = yield* seedProject
      const feed = yield* TicketActivityFeed.TicketActivityFeed
      const ids = ["T-1", "T-2", "T-404"].map((id) => TicketId.make(id))
      yield* Effect.gen(function* () {
        const prepared = yield* feed.prepareList(ids, read)
        for (const id of ids) {
          expect(yield* Effect.result(prepared(id))).toEqual(
            yield* Effect.result(feed.list(id, undefined))
          )
        }
      }).pipe(
        Effect.provideService(
          ProjectScope,
          projectScope("member", "client", {
            userId: project.user,
            organizationId: project.organizationId,
            orgSlug: project.slug,
            slug: project.slug,
            projectId: project.projectId
          })
        )
      )
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )
})
