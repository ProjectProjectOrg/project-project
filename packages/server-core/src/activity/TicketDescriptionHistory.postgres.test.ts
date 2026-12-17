// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import { NotFound, ProjectScope } from "@pp/shared"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import { Client } from "pg"
import { describe, expect } from "vitest"

import { projectScope } from "../access/testing"
import { contentHash } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { makeTicketDocument } from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as Users from "../users/Users"
import * as TicketActivity from "./TicketActivity"
import * as TicketDescriptionHistory from "./TicketDescriptionHistory"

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

const TestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped({
      prefix: "projectproject-description-history-"
    })
    const markdown = Markdown.layer.pipe(
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ PROJECTS_DIR: root }))
      )
    )
    return TicketDescriptionHistory.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          TicketActivity.layer.pipe(Layer.provide(markdown)),
          Users.layer,
          Layer.mock(TicketDocs.TicketDocs, {
            read: (_orgSlug, _slug, id) =>
              id === "T-404"
                ? Effect.fail(new NotFound())
                : Effect.succeed(makeTicketDocument(id))
          })
        )
      ),
      Layer.provideMerge(markdown),
      Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive)))
    )
  })
).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const bodies = {
  first: "# Plan",
  second: "# Plan\n\nDraft",
  third: "# Plan\n\nDraft, reviewed",
  unsaved: "# Plan\n\nNever snapshotted"
}
const hash = (key: keyof typeof bodies) => contentHash(bodies[key])

const seed = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const fixture = {
    user: `history-user-${suffix}`,
    organizationId: `history-org-${suffix}`,
    slug: `history-${suffix}`,
    projectId: randomUUID(),
    legacy: randomUUID(),
    session: randomUUID(),
    sessionAutosave: randomUUID(),
    missingBlob: randomUUID(),
    otherTicket: randomUUID(),
    revertEdit: randomUUID(),
    revertRestore: randomUUID(),
    preUpgrade: randomUUID(),
    postUpgrade: randomUUID()
  }
  yield* withClient(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, 'Ada', $2, now(), now())`,
      [fixture.user, `${fixture.user}@example.com`]
    )
    await client.query(
      `insert into organization (id, name, slug, created_at)
         values ($1, 'History', $2, now())`,
      [fixture.organizationId, fixture.slug]
    )
    await client.query(
      `insert into project_index
           (id, slug, organization_id, key, name, icon, color, created_by, created_at)
         values ($1, $2, $3, 'T', 'History', 'folder', 'blue', $4, now())`,
      [fixture.projectId, fixture.slug, fixture.organizationId, fixture.user]
    )
    const edit = (
      id: string,
      ticket: string,
      at: string,
      change: Record<string, string>
    ) =>
      client.query(
        `insert into ticket_activity (id, project_id, ticket_id, occurred_at, actor_kind, actor_user_id, change)
           values ($1, $2, $3, $4, 'user', $5, $6)`,
        [
          id,
          fixture.projectId,
          ticket,
          at,
          fixture.user,
          JSON.stringify({ kind: "description_edited", ...change })
        ]
      )
    await edit(fixture.legacy, "T-1", "2026-03-01T09:00:00Z", {})
    await edit(fixture.session, "T-1", "2026-03-01T10:00:00Z", {
      fromHash: hash("first"),
      toHash: hash("second")
    })
    await edit(fixture.sessionAutosave, "T-1", "2026-03-01T10:05:00Z", {
      fromHash: hash("second"),
      toHash: hash("third")
    })
    await edit(fixture.missingBlob, "T-1", "2026-03-01T11:00:00Z", {
      fromHash: hash("third"),
      toHash: hash("unsaved")
    })
    await edit(fixture.otherTicket, "T-2", "2026-03-01T10:02:00Z", {
      fromHash: hash("first"),
      toHash: hash("second")
    })
    await edit(fixture.revertEdit, "T-3", "2026-03-01T10:00:00Z", {
      fromHash: hash("first"),
      toHash: hash("second")
    })
    await edit(fixture.revertRestore, "T-3", "2026-03-01T10:01:00Z", {
      fromHash: hash("second"),
      toHash: hash("first")
    })
    await edit(fixture.preUpgrade, "T-4", "2026-03-01T10:00:00Z", {
      fromHash: hash("unsaved"),
      toHash: hash("second")
    })
    await edit(fixture.postUpgrade, "T-4", "2026-03-01T10:02:00Z", {
      fromHash: hash("second"),
      toHash: hash("third")
    })
  })
  yield* Effect.addFinalizer(() =>
    withClient(async (client) => {
      await client.query("delete from organization where id = $1", [
        fixture.organizationId
      ])
      await client.query(`delete from "user" where id = $1`, [fixture.user])
    })
  )
  const markdown = yield* Markdown.Markdown
  for (const key of ["first", "second", "third"] as const)
    yield* markdown.saveDescriptionSnapshot(
      fixture.slug,
      fixture.slug,
      bodies[key]
    )
  return fixture
})

const inProject = (fixture: Effect.Success<typeof seed>) =>
  Effect.provideService(
    ProjectScope,
    projectScope("member", "client", {
      userId: fixture.user,
      organizationId: fixture.organizationId,
      orgSlug: fixture.slug,
      slug: fixture.slug,
      projectId: fixture.projectId
    })
  )

describe.skipIf(!databaseUrl)("ticket description history", () => {
  it.live(
    "lists autosave sessions newest first and flags revisions it can't show",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const history = yield* TicketDescriptionHistory.TicketDescriptionHistory
        const { items } = yield* history.list("T-1").pipe(inProject(fixture))

        expect(
          items.map(({ id, occurredAt, fromHash, toHash, available }) => ({
            id,
            occurredAt: occurredAt.toISOString(),
            fromHash,
            toHash,
            available
          }))
        ).toEqual([
          {
            id: fixture.missingBlob,
            occurredAt: "2026-03-01T11:00:00.000Z",
            fromHash: hash("third"),
            toHash: hash("unsaved"),
            available: false
          },
          {
            id: fixture.session,
            occurredAt: "2026-03-01T10:05:00.000Z",
            fromHash: hash("first"),
            toHash: hash("third"),
            available: true
          },
          {
            id: fixture.legacy,
            occurredAt: "2026-03-01T09:00:00.000Z",
            fromHash: null,
            toHash: null,
            available: false
          }
        ])
        expect(items[0].actor).toMatchObject({
          kind: "user",
          user: { id: fixture.user, name: "Ada" }
        })
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.live(
    "returns both bodies of a session and nothing for revisions it can't show",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const history = yield* TicketDescriptionHistory.TicketDescriptionHistory
        const revision = (ticketId: string, revisionId: string) =>
          history.getRevision(ticketId, revisionId).pipe(inProject(fixture))

        expect(yield* revision("T-1", fixture.session)).toMatchObject({
          id: fixture.session,
          fromHash: hash("first"),
          toHash: hash("third"),
          fromBody: bodies.first,
          toBody: bodies.third
        })
        for (const [ticketId, revisionId] of [
          ["T-1", fixture.legacy],
          ["T-1", fixture.missingBlob],
          ["T-1", fixture.sessionAutosave],
          ["T-1", fixture.otherTicket],
          ["T-404", fixture.session]
        ]) {
          expect(
            (yield* Effect.flip(revision(ticketId, revisionId)))._tag
          ).toBe("NotFound")
        }
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.live(
    "keeps an edit and its immediate restore separate within the coalesce window",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const history = yield* TicketDescriptionHistory.TicketDescriptionHistory
        const { items } = yield* history.list("T-3").pipe(inProject(fixture))

        expect(
          items.map(({ id, fromHash, toHash, available }) => ({
            id,
            fromHash,
            toHash,
            available
          }))
        ).toEqual([
          {
            id: fixture.revertRestore,
            fromHash: hash("second"),
            toHash: hash("first"),
            available: true
          },
          {
            id: fixture.revertEdit,
            fromHash: hash("first"),
            toHash: hash("second"),
            available: true
          }
        ])
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.live(
    "keeps a stored edit separate when coalescing would absorb it into unavailable history",
    () =>
      Effect.gen(function* () {
        const fixture = yield* seed
        const history = yield* TicketDescriptionHistory.TicketDescriptionHistory
        const { items } = yield* history.list("T-4").pipe(inProject(fixture))

        expect(
          items.map(({ id, fromHash, toHash, available }) => ({
            id,
            fromHash,
            toHash,
            available
          }))
        ).toEqual([
          {
            id: fixture.postUpgrade,
            fromHash: hash("second"),
            toHash: hash("third"),
            available: true
          },
          {
            id: fixture.preUpgrade,
            fromHash: hash("unsaved"),
            toHash: hash("second"),
            available: false
          }
        ])
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )
})
