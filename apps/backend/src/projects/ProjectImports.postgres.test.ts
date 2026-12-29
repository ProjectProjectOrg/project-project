// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder } from "@pp/db"
import { orgScope, projectScope } from "@pp/server-core/access/testing"
import { passthroughTicketActivity } from "@pp/server-core/activity/testing"
import * as Docs from "@pp/server-core/docs/Docs"
import * as LibraryDocs from "@pp/server-core/library/LibraryDocs"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import { contentHash } from "@pp/server-core/markdown/fileContent"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import { FinishedStatuses } from "@pp/server-core/projects/FinishedStatuses"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectExport from "@pp/server-core/projects/ProjectExport"
import * as ProjectImports from "@pp/server-core/projects/ProjectImports"
import { tarGz } from "@pp/server-core/projects/tarGz"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as S3Storage from "@pp/server-core/storage/S3Storage"
import * as TicketIndexServices from "@pp/server-core/tickets/indexLayer"
import { FakeTicketPublishing } from "@pp/server-core/tickets/testing"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as Users from "@pp/server-core/users/Users"
import {
  CreatableProjectKey,
  OrgScope,
  ProjectScope,
  TypeDraft,
  BlockDraft
} from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Redacted from "effect/Redacted"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { WorkflowEngine } from "effect/workflow"
import { Pool, type QueryResultRow } from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect } from "vitest"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
const decodeBlock = Schema.decodeUnknownSync(BlockDraft)
const decodeType = Schema.decodeUnknownSync(TypeDraft)
const decodeKey = Schema.decodeSync(CreatableProjectKey)

describe.skipIf(!databaseUrl)("project import", () => {
  const suffix = randomUUID().slice(0, 8)
  const source = { id: `src-${suffix}`, slug: `src-${suffix}` }
  const targets: Array<string> = []
  let target = { id: "", slug: "" }
  const importer = `importer-${suffix}`
  const ada = `ada-${suffix}`
  const bob = `bob-${suffix}`
  const sourceProjectId = randomUUID()
  const attachmentId = "01K0000000000000000000000A"
  const objects = new Map<string, Uint8Array>()
  let pool: Pool

  const queryRows = <T extends QueryResultRow>(
    text: string,
    values: ReadonlyArray<unknown>
  ) =>
    Effect.promise(() => pool.query<T>(text, [...values])).pipe(
      Effect.map((r) => r.rows)
    )
  let root: string

  const connection: S3Storage.S3Connection = {
    endpoint: "https://s3.example.com",
    bucket: "bucket",
    region: "auto",
    keyPrefix: null,
    forcePathStyle: true,
    accessKeyId: "key",
    secretAccessKey: "secret"
  }

  const layer = (
    workflowEngine = WorkflowEngine.layerMemory,
    transactionalTicketReads?: Array<string>
  ) => {
    const db = DbLive.pipe(
      Layer.provideMerge(
        PgClient.layer({ url: Redacted.make(databaseUrl!), maxConnections: 2 })
      )
    )
    const markdown = Markdown.layer.pipe(
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ PROJECTS_DIR: root }))
      )
    )
    const storage = Layer.mergeAll(
      Layer.mock(OrgStorage.OrgStorage, {
        requireConnection: () => Effect.succeed(connection)
      }),
      Layer.mock(S3Storage.S3Storage, {
        putObject: (_c, key, _type, bytes) =>
          Effect.sync(() => void objects.set(key, bytes)),
        getObject: (_c, key) => Effect.succeed(objects.get(key) ?? null),
        headObject: (_c, key) =>
          Effect.succeed(
            objects.has(key)
              ? {
                  byteSize: objects.get(key)!.byteLength,
                  contentType: null,
                  contentHash: null
                }
              : null
          ),
        deleteObject: (_c, key) => Effect.sync(() => void objects.delete(key))
      })
    )
    const ticketDocs = TicketDocs.layer.pipe(
      Layer.provide(FakeTicketPublishing),
      Layer.provide(markdown),
      Layer.provide(KeyedLock.layer),
      Layer.provide(passthroughTicketActivity),
      Layer.provide(FinishedStatuses.layer.pipe(Layer.provide(db)))
    )
    const index = TicketIndexServices.layer.pipe(Layer.provide(ticketDocs))
    const importTicketDocs = transactionalTicketReads
      ? Layer.effect(
          TicketDocs.TicketDocs,
          Effect.gen(function* () {
            const docs = yield* TicketDocs.TicketDocs
            const { transactionService } = yield* PgClient.PgClient
            return {
              ...docs,
              read: (...args) =>
                Effect.gen(function* () {
                  if (
                    Option.isSome(
                      yield* Effect.serviceOption(transactionService)
                    )
                  )
                    transactionalTicketReads.push(args[2])
                  return yield* docs.read(...args)
                })
            } satisfies TicketDocs.TicketDocs["Service"]
          })
        ).pipe(Layer.provide(ticketDocs))
      : ticketDocs
    return Layer.mergeAll(
      ProjectImports.ProjectImportWorkflowLive.pipe(
        Layer.provideMerge(ProjectImports.layer),
        Layer.provide(importTicketDocs)
      ),
      ProjectExport.layer
    ).pipe(
      Layer.provideMerge(workflowEngine),
      Layer.provide(index),
      Layer.provide(ticketDocs),
      Layer.provide(Users.layer),
      Layer.provide(ProjectDocs.layer),
      Layer.provideMerge(Docs.layer.pipe(Layer.provide(KeyedLock.layer))),
      Layer.provideMerge(LibraryDocs.layer.pipe(Layer.provide(markdown))),
      Layer.provideMerge(markdown),
      Layer.provide(storage),
      Layer.provideMerge(db),
      Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)),
      Layer.orDie
    )
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    ) {
      throw new Error("Test requires an isolated local database")
    }
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    for (const [id, name] of [
      [importer, "Imogen"],
      [ada, "Ada"],
      [bob, "Bob"]
    ]) {
      await pool.query(
        'INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
        [id, name, `${id}@example.test`]
      )
    }
    await pool.query(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $1, $2, now())",
      [source.id, source.slug]
    )
    for (const [org, userId] of [
      [source.id, ada],
      [source.id, bob]
    ]) {
      await pool.query(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ($1, $2, $3, 'member', now())",
        [randomUUID(), org, userId]
      )
    }
    await pool.query(
      "INSERT INTO project_index (id, slug, organization_id, key, name, icon, color, created_by, next_ticket_number) VALUES ($1, 'src', $2, 'T', 'Source', 'x', '#000000', $3, 2)",
      [sourceProjectId, source.id, ada]
    )
    for (const userId of [ada, bob]) {
      await pool.query(
        "INSERT INTO project_member (project_id, organization_id, user_id, role_id) VALUES ($1, $2, $3, $4)",
        [
          sourceProjectId,
          source.id,
          userId,
          userId === ada ? "pm" : "developer"
        ]
      )
    }
    await pool.query(
      "INSERT INTO project_status (project_id, slug, label, icon, color, phase, order_key, created_by) VALUES ($1, 'todo', 'Todo', 'circle', 'gray', 'unstarted', 'a0', $2)",
      [sourceProjectId, bob]
    )
    await pool.query(
      "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by) VALUES ($1, $2, $3, $4, 'source-object', 'shot.png', 'image/png', 5, 'live', $5)",
      [attachmentId, source.id, source.slug, sourceProjectId, bob]
    )
    await pool.query(
      "INSERT INTO attachment_reference (attachment_id, project_id, holder_kind, holder_id, organization_id) VALUES ($1, $2, 'ticket', 'T-1', (SELECT organization_id FROM project_index WHERE id = $2))",
      [attachmentId, sourceProjectId]
    )
    await pool.query(
      `INSERT INTO ticket_activity (id, project_id, ticket_id, occurred_at, actor_kind, actor_user_id, change) VALUES ($1, $2, 'T-1', now(), 'user', $3, '{"kind":"description_edited"}')`,
      [randomUUID(), sourceProjectId, bob]
    )
    objects.set("source-object", new TextEncoder().encode("bytes"))
  })

  beforeEach(async () => {
    const id = `dst-${suffix}-${targets.length}`
    targets.push(id)
    target = { id, slug: id }
    await pool.query(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $1, $2, now())",
      [target.id, target.slug]
    )
    for (const userId of [importer, ada]) {
      await pool.query(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ($1, $2, $3, 'member', now())",
        [randomUUID(), target.id, userId]
      )
    }
  })

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM organization WHERE id = ANY($1)", [
        [source.id, ...targets]
      ])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [
        [importer, ada, bob]
      ])
      await pool.end()
    }
  })

  const writeSource = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const libraryDocs = yield* LibraryDocs.LibraryDocs
    yield* libraryDocs.writeBlock(
      source.slug,
      null,
      decodeBlock({
        key: "incident-note",
        name: "Incident note",
        icon: "FileText",
        color: null,
        description: "",
        sync: true,
        content: "Source incident template"
      })
    )
    const sourceType = decodeType({
      key: "incident",
      name: "Incident",
      icon: "Bug",
      color: null,
      description: "Urgent work",
      priority: "high",
      tags: [],
      body: '<block type="incident-note">\n\n</block>'
    })
    yield* libraryDocs.writeType(source.slug, null, sourceType)
    yield* libraryDocs.writeType(
      source.slug,
      null,
      decodeType({
        ...sourceType,
        key: "bug",
        name: "Bug",
        body: "Source Bug template"
      })
    )
    yield* libraryDocs.writeType(target.slug, null, {
      ...sourceType,
      body: "Destination template"
    })
    const dir = path.join(root, "orgs", source.slug, "projects", "src")
    yield* fs.makeDirectory(path.join(dir, "tickets"), { recursive: true })
    yield* fs.makeDirectory(path.join(dir, "groups"), { recursive: true })
    yield* fs.writeFileString(
      path.join(dir, "groups", "G-1.md"),
      `---\nid: G-1\nname: Source sprint\nkind: sprint\ncolor: '#8b5cf6'\ntickets: []\nstartsAt: null\nendsAt: null\ncompletedAt: null\ncreatedBy: ${ada}\ncreatedAt: '2026-01-01T00:00:00.000Z'\nupdatedAt: '2026-01-01T00:00:00.000Z'\n---\n`
    )
    yield* fs.writeFileString(
      path.join(dir, "project.md"),
      `---\norg: ${source.slug}\nslug: src\nformerKeys: [OLD]\nname: Source\ncreatedAt: 2026-01-01T00:00:00.000Z\n---\n`
    )
    yield* fs.writeFileString(
      path.join(dir, "tickets", "T-1.md"),
      [
        "---",
        "id: T-1",
        "title: First",
        "status: todo",
        "type: incident",
        "rank: a0",
        "sprint: G-1",
        "priority: med",
        "tags: []",
        `assignees: [${ada}, ${bob}]`,
        `createdBy: ${ada}`,
        "createdAt: '2026-01-01T00:00:00.000Z'",
        "updatedAt: '2026-01-01T00:00:00.000Z'",
        "---",
        "",
        `See [T-2](mention:ticket/T-2). ![shot](/api/attachments/${source.slug}/${attachmentId})`,
        "See also [OLD-99](mention:ticket/OLD-99).",
        "Read the [old page](https://old.example/about).",
        "",
        '<block type="incident-note" sync>',
        "Stale ticket snapshot",
        "</block>",
        "",
        "<!-- comments:start -->",
        "<!-- comment:c_bob -->",
        "---",
        "author:",
        "  kind: user",
        `  userId: ${bob}`,
        "origin: native",
        "createdAt: 2026-01-02T00:00:00.000Z",
        "---",
        "On it.",
        "<!-- comments:end -->",
        ""
      ].join("\n")
    )
    yield* fs.writeFileString(
      path.join(dir, "tickets", "T-2.md"),
      `---\nid: T-2\ntitle: Second\nstatus: todo\ntype: bug\nrank: a1\npriority: med\ndue: '2027-02-12'\ntags: []\ncreatedBy: ${ada}\ncreatedAt: '2026-01-01T00:00:00.000Z'\nupdatedAt: '2026-01-01T00:00:00.000Z'\n---\n`
    )
    yield* Effect.promise(() =>
      pool.query(
        "INSERT INTO comment_index (id, project_id, ticket_id, origin, author_kind, author_id, created_at) VALUES ('c_bob', $1, 'T-1', 'native', 'user', $2, '2026-01-02T00:00:00Z') ON CONFLICT DO NOTHING",
        [sourceProjectId, bob]
      )
    )
  })

  const exported = Effect.gen(function* () {
    const projectExport = yield* ProjectExport.ProjectExport
    const archive = yield* projectExport.archive().pipe(
      Effect.provideService(
        ProjectScope,
        projectScope("member", "pm", {
          userId: ada,
          organizationId: source.id,
          orgSlug: source.slug,
          projectId: sourceProjectId,
          slug: "src"
        })
      ),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ BETTER_AUTH_URL: "https://old.example" })
        )
      )
    )
    return archive.stream
  })

  const asImporter = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      effect,
      OrgScope,
      orgScope("member", {
        userId: importer,
        organizationId: target.id,
        orgSlug: target.slug
      })
    )

  it.live(
    "moves a project into another org under a new key, linking the people chosen and keeping the rest as imported authors",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
          yield* Effect.gen(function* () {
            yield* writeSource
            const notesDir = `${root}/orgs/${source.slug}/projects/src/notes`
            yield* fs.makeDirectory(notesDir, { recursive: true })
            for (let i = 0; i < 105; i++) {
              yield* fs.writeFileString(
                `${notesDir}/${i}.md`,
                `Source note ${i}`
              )
            }
            const imports = yield* ProjectImports.ProjectImports
            const uploaded = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            expect(uploaded).toMatchObject({
              status: "ready",
              source: { key: "T", name: "Source" },
              counts: { tickets: 2, attachments: 1, missingAttachments: 0 },
              types: [
                { sourceKey: "bug", key: "bug", name: "Bug" },
                { sourceKey: "incident", key: "incident2", name: "Incident2" }
              ]
            })
            expect(
              uploaded.people.find((person) => person.id === ada)
                ?.suggestedUserId
            ).toBe(ada)

            const result = yield* imports
              .run(uploaded.id, {
                name: "Moved",
                slug: "moved",
                key: decodeKey("PP"),
                people: [
                  { sourceUserId: ada, userId: ada },
                  { sourceUserId: bob, userId: null }
                ]
              })
              .pipe(asImporter)
            expect(result.status).toBe("importing")
            const finished = yield* imports.get(uploaded.id).pipe(
              asImporter,
              Effect.repeat({
                while: (current) => current.status === "importing",
                schedule: Schedule.spaced("20 millis")
              }),
              Effect.timeout("10 seconds")
            )
            expect(finished).toMatchObject({
              status: "succeeded",
              destination: { slug: "moved" }
            })
            const [project] = yield* queryRows<{
              id: string
              published_at: Date | null
              key: string
              next_ticket_number: number
            }>(
              "SELECT id, published_at, key, next_ticket_number FROM project_index WHERE organization_id = $1 AND slug = 'moved'",
              [target.id]
            )
            expect(project.published_at).not.toBeNull()
            expect(project.key).toBe("PP")
            expect(project.next_ticket_number).toBe(3)
            expect(
              yield* queryRows(
                "SELECT ticket_id, kind, target FROM project_import_reference WHERE project_id = $1 ORDER BY kind",
                [project.id]
              )
            ).toEqual([
              {
                ticket_id: "PP-1",
                kind: "link",
                target: "https://old.example/about"
              },
              { ticket_id: "PP-1", kind: "ticket", target: "OLD-99" }
            ])
            expect(
              yield* queryRows(
                "SELECT references_scanned FROM project_import WHERE id = $1",
                [uploaded.id]
              )
            ).toEqual([{ references_scanned: true }])
            expect(
              yield* queryRows(
                "SELECT sprint_id FROM ticket_index WHERE project_id = $1 AND ticket_id = 'PP-1'",
                [project.id]
              )
            ).toEqual([{ sprint_id: "G-1" }])
            expect(
              yield* queryRows<{ key: string; current: boolean }>(
                "SELECT key, current FROM project_key WHERE project_id = $1 ORDER BY key",
                [project.id]
              )
            ).toEqual([
              { key: "OLD", current: false },
              { key: "PP", current: true },
              { key: "T", current: false }
            ])
            expect(
              yield* queryRows<{ ticket_id: string; due: string | null }>(
                "SELECT ticket_id, due::text FROM ticket_index WHERE project_id = $1 ORDER BY ticket_id",
                [project.id]
              )
            ).toEqual([
              { ticket_id: "PP-1", due: null },
              { ticket_id: "PP-2", due: "2027-02-12" }
            ])
            expect(
              yield* queryRows<{ user_id: string; role_id: string }>(
                "SELECT user_id, role_id FROM project_member WHERE project_id = $1 ORDER BY user_id",
                [project.id]
              )
            ).toEqual(
              [
                { user_id: ada, role_id: "pm" },
                { user_id: importer, role_id: "pm" }
              ].toSorted((a, b) => a.user_id.localeCompare(b.user_id))
            )
            expect(
              yield* queryRows(
                "SELECT author_kind, imported_name, imported_source, imported_id, origin FROM comment_index WHERE project_id = $1",
                [project.id]
              )
            ).toEqual([
              {
                author_kind: "imported",
                imported_name: "Bob",
                imported_source: "projectproject",
                imported_id: bob,
                origin: "projectproject"
              }
            ])
            expect(
              yield* queryRows(
                "SELECT actor_kind, imported_name, ticket_id FROM ticket_activity WHERE project_id = $1",
                [project.id]
              )
            ).toEqual([
              {
                actor_kind: "imported",
                imported_name: "Bob",
                ticket_id: "PP-1"
              }
            ])
            const [attachment] = yield* queryRows<{
              id: string
              status: string
              object_key: string
              uploaded_by: string
            }>(
              "SELECT id, status, object_key, uploaded_by FROM attachment_index WHERE project_id = $1",
              [project.id]
            )
            expect(attachment).toMatchObject({
              status: "live",
              uploaded_by: importer
            })
            expect(attachment.id).not.toBe(attachmentId)
            expect(objects.get(attachment.object_key)).toEqual(
              new TextEncoder().encode("bytes")
            )

            const ticket = yield* fs.readFileString(
              `${root}/orgs/${target.slug}/projects/moved/tickets/PP-1.md`
            )
            for (let i = 0; i < 105; i++) {
              expect(
                yield* fs.readFileString(
                  `${root}/orgs/${target.slug}/projects/moved/notes/${i}.md`
                )
              ).toBe(`Source note ${i}`)
            }
            expect(ticket).toContain("[PP-2](mention:ticket/PP-2)")
            expect(ticket).toContain("type: incident2")
            expect(ticket).toContain("Source incident template")
            expect(ticket).not.toContain("Stale ticket snapshot")
            expect(ticket).not.toContain('type="incident-note" sync')
            expect(
              yield* fs.readFileString(
                `${root}/orgs/${target.slug}/projects/moved/tickets/PP-2.md`
              )
            ).toContain("type: bug")
            expect(
              yield* fs.readFileString(
                `${root}/orgs/${target.slug}/projects/moved/types/bug.md`
              )
            ).toContain("Source Bug template")
            const importedType = yield* fs.readFileString(
              `${root}/orgs/${target.slug}/projects/moved/types/incident2.md`
            )
            expect(importedType).toContain("name: Incident2")
            expect(importedType).toContain("Source incident template")
            expect(
              yield* fs.readFileString(
                `${root}/orgs/${target.slug}/types/incident.md`
              )
            ).toContain("Destination template")
            expect(ticket).toContain(
              `/api/attachments/${target.slug}/${attachment.id}`
            )
            expect(ticket).toContain(`assignees:\n  - ${ada}\n`)
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "carries, rewrites and rehashes the description history snapshots the activity refers to",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
          yield* Effect.gen(function* () {
            yield* writeSource
            const markdown = yield* Markdown.Markdown
            const before = yield* markdown.saveDescriptionSnapshot(
              source.slug,
              "src",
              "Was [T-2](mention:ticket/T-2)"
            )
            const after = yield* markdown.saveDescriptionSnapshot(
              source.slug,
              "src",
              `Now [T-2](mention:ticket/T-2) for [Ada](mention:user/${ada})`
            )
            const unreferenced = yield* markdown.saveDescriptionSnapshot(
              source.slug,
              "src",
              "A ticket that moved away"
            )
            const activityId = randomUUID()
            yield* Effect.acquireRelease(
              Effect.promise(() =>
                pool.query(
                  "INSERT INTO ticket_activity (id, project_id, ticket_id, occurred_at, actor_kind, actor_user_id, change) VALUES ($1, $2, 'T-1', now(), 'user', $3, $4)",
                  [
                    activityId,
                    sourceProjectId,
                    ada,
                    {
                      kind: "description_edited",
                      fromHash: before,
                      toHash: after
                    }
                  ]
                )
              ),
              () =>
                Effect.promise(() =>
                  pool.query("DELETE FROM ticket_activity WHERE id = $1", [
                    activityId
                  ])
                )
            )
            const imports = yield* ProjectImports.ProjectImports
            const uploaded = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            yield* imports
              .run(uploaded.id, {
                name: "History",
                slug: "history",
                key: decodeKey("HIS"),
                people: [{ sourceUserId: ada, userId: ada }]
              })
              .pipe(asImporter)
            const finished = yield* imports.get(uploaded.id).pipe(
              asImporter,
              Effect.repeat({
                while: (current) => current.status === "importing",
                schedule: Schedule.spaced("20 millis")
              }),
              Effect.timeout("10 seconds")
            )
            expect(finished.status).toBe("succeeded")
            const importedBefore = contentHash(
              "Was [HIS-2](mention:ticket/HIS-2)"
            )
            const importedAfter = contentHash(
              `Now [HIS-2](mention:ticket/HIS-2) for [Ada](mention:user/${ada})`
            )
            expect(
              yield* markdown.readDescriptionSnapshot(
                target.slug,
                "history",
                importedBefore
              )
            ).toBe("Was [HIS-2](mention:ticket/HIS-2)")
            expect(
              yield* markdown.readDescriptionSnapshot(
                target.slug,
                "history",
                importedAfter
              )
            ).toBe(
              `Now [HIS-2](mention:ticket/HIS-2) for [Ada](mention:user/${ada})`
            )
            const importedActivity = yield* Effect.promise(() =>
              pool.query<{
                change: Readonly<{
                  kind: string
                  fromHash?: string
                  toHash?: string
                }>
              }>(
                "SELECT a.change FROM ticket_activity a JOIN project_index p ON p.id = a.project_id WHERE p.organization_id = $1 AND p.slug = 'history' AND a.ticket_id = 'HIS-1' AND a.change->>'kind' = 'description_edited'",
                [target.id]
              )
            )
            expect(importedActivity.rows.map((r) => r.change)).toContainEqual({
              kind: "description_edited",
              fromHash: importedBefore,
              toHash: importedAfter
            })
            expect([
              ...(yield* markdown.existingDescriptionSnapshots(
                target.slug,
                "history",
                [unreferenced]
              ))
            ]).toEqual([])
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "stages one candidate per ticket and target when staging is replayed",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
          const transactionalTicketReads: Array<string> = []
          const pausedWorkflow = Layer.effect(
            WorkflowEngine.WorkflowEngine,
            Effect.gen(function* () {
              const engine = yield* WorkflowEngine.WorkflowEngine
              return {
                ...engine,
                register: (workflow, _execute) =>
                  engine.register(workflow, () => Effect.never)
              } satisfies WorkflowEngine.WorkflowEngine["Service"]
            })
          ).pipe(Layer.provide(WorkflowEngine.layerMemory))
          yield* Effect.gen(function* () {
            yield* writeSource
            const imports = yield* ProjectImports.ProjectImports
            const { id } = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            yield* imports
              .run(id, {
                name: "Replay",
                slug: "replay",
                key: decodeKey("RPL"),
                people: []
              })
              .pipe(asImporter)
            const { steps } = imports
            yield* steps.ensureHidden(id, 1)
            const batches = yield* steps.documentBatches(id, 1)
            for (let batch = 0; batch < batches; batch++)
              yield* steps.writeDocuments(id, 1, batch)
            yield* steps.recordAttachments(id, 1)
            yield* steps.index(id, 1)
            yield* steps.stageReferenceCandidates(id, 1)
            yield* steps.stageReferenceCandidates(id, 1)
            const { rows } = yield* Effect.promise(() =>
              pool.query(
                "SELECT ticket_id, kind, target FROM project_import_reference WHERE project_id = (SELECT destination_project_id FROM project_import WHERE id = $1) ORDER BY ticket_id, kind, target",
                [id]
              )
            )
            expect(rows).toEqual([
              {
                ticket_id: "RPL-1",
                kind: "link",
                target: "https://old.example/about"
              },
              { ticket_id: "RPL-1", kind: "ticket", target: "OLD-99" },
              { ticket_id: "RPL-1", kind: "ticket", target: "RPL-2" }
            ])
            transactionalTicketReads.length = 0
            yield* steps.publish(id, 1)
            expect(transactionalTicketReads).toEqual([])
          }).pipe(
            Effect.provide(layer(pausedWorkflow, transactionalTicketReads))
          )
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "leaves a failed import retryable when dispatching its workflow fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({
            prefix: "pp-import-dispatch-"
          })
          yield* Effect.gen(function* () {
            yield* writeSource
            const imports = yield* ProjectImports.ProjectImports
            const uploaded = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            const result = yield* Effect.exit(
              imports
                .run(uploaded.id, {
                  name: "Dispatch failure",
                  slug: "dispatch-failure",
                  key: decodeKey("DSP"),
                  people: []
                })
                .pipe(asImporter)
            )
            expect(result._tag).toBe("Failure")
            expect(
              (yield* imports.get(uploaded.id).pipe(asImporter)).status
            ).toBe("failed")
          }).pipe(
            Effect.provide(
              layer(
                Layer.mock(WorkflowEngine.WorkflowEngine, {
                  register: () => Effect.void,
                  execute: () => Effect.die("workflow dispatch failed")
                })
              )
            )
          )
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live("removes staged objects when an upload is interrupted", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-abort-" })
        yield* Effect.gen(function* () {
          yield* writeSource
          const imports = yield* ProjectImports.ProjectImports
          const before = new Set(objects.keys())
          const upload = yield* Effect.forkScoped(
            imports
              .upload(Stream.concat(yield* exported, Stream.never))
              .pipe(asImporter)
          )
          const staged = yield* Effect.sync(() =>
            [...objects.keys()].filter((key) => !before.has(key))
          ).pipe(
            Effect.repeat({
              while: (keys) => keys.length === 0,
              schedule: Schedule.spaced("20 millis")
            }),
            Effect.timeout("2 seconds")
          )
          yield* Fiber.interrupt(upload)
          expect(staged.some((key) => objects.has(key))).toBe(false)
        }).pipe(Effect.provide(layer()))
      })
    ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live("keeps an import cancelled while its upload finishes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        root = yield* fs.makeTempDirectoryScoped({
          prefix: "pp-import-cancel-upload-"
        })
        yield* Effect.gen(function* () {
          yield* writeSource
          const imports = yield* ProjectImports.ProjectImports
          const before = new Set(objects.keys())
          const finish = yield* Deferred.make<void>()
          const upload = yield* Effect.forkScoped(
            imports
              .upload(
                Stream.concat(
                  yield* exported,
                  Stream.fromEffectDrain(Deferred.await(finish))
                )
              )
              .pipe(asImporter)
          )
          const staged = yield* Effect.sync(() =>
            [...objects.keys()].filter((key) => !before.has(key))
          ).pipe(
            Effect.repeat({
              while: (keys) => keys.length === 0,
              schedule: Schedule.spaced("20 millis")
            }),
            Effect.timeout("2 seconds")
          )
          const id = staged[0].split("/imports/")[1].split("/")[0]
          yield* imports.cancel(id).pipe(asImporter)
          yield* Deferred.succeed(finish, undefined)
          expect(yield* Effect.flip(Fiber.join(upload))).toMatchObject({
            _tag: "ProjectImportInvalid",
            kind: "upload_interrupted"
          })
          expect((yield* imports.get(id).pipe(asImporter)).status).toBe(
            "cancelled"
          )
          expect(staged.some((key) => objects.has(key))).toBe(false)
        }).pipe(Effect.provide(layer()))
      })
    ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live("deletes uploaded files when an import is cancelled", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
        yield* Effect.gen(function* () {
          yield* writeSource
          const imports = yield* ProjectImports.ProjectImports
          const before = new Set(objects.keys())
          const uploaded = yield* imports
            .upload(yield* exported)
            .pipe(asImporter)
          const staged = [...objects.keys()].filter((key) => !before.has(key))
          expect(staged).toHaveLength(1)
          const cancelled = yield* imports.cancel(uploaded.id).pipe(asImporter)
          expect(cancelled.status).toBe("cancelled")
          expect(staged.filter((key) => objects.has(key))).toEqual([])
        }).pipe(Effect.provide(layer()))
      }).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
    )
  )

  it.live("refuses a key already claimed in the destination organization", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-key-" })
        yield* Effect.gen(function* () {
          yield* writeSource
          const imports = yield* ProjectImports.ProjectImports
          const projectId = randomUUID()
          yield* Effect.promise(async () => {
            await pool.query(
              "INSERT INTO project_index (id, organization_id, slug, key, name, icon, color, created_by) VALUES ($1, $2, 'taken', 'TAK', 'Taken', 'folder', '#000000', $3)",
              [projectId, target.id, importer]
            )
            await pool.query(
              "INSERT INTO project_key (organization_id, key, project_id, current) VALUES ($1, 'TAK', $2, true)",
              [target.id, projectId]
            )
          })
          const uploaded = yield* imports
            .upload(yield* exported)
            .pipe(asImporter)
          const error = yield* Effect.flip(
            imports
              .run(uploaded.id, {
                name: "Copy",
                slug: "copy",
                key: decodeKey("TAK"),
                people: []
              })
              .pipe(asImporter)
          )
          expect(error).toMatchObject({
            _tag: "ProjectIdentifierTaken",
            kind: "key"
          })
          expect(
            (yield* imports.get(uploaded.id).pipe(asImporter)).status
          ).toBe("ready")
          yield* imports.cancel(uploaded.id).pipe(asImporter)
        }).pipe(Effect.provide(layer()))
      })
    ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live("expires abandoned uploads without deleting active imports", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        root = yield* fs.makeTempDirectoryScoped({
          prefix: "pp-import-expire-"
        })
        yield* Effect.gen(function* () {
          yield* writeSource
          const imports = yield* ProjectImports.ProjectImports
          const uploaded = yield* imports
            .upload(yield* exported)
            .pipe(asImporter)
          const staged = [...objects.keys()].filter((key) =>
            key.includes(uploaded.id)
          )
          expect(staged).toHaveLength(1)
          const active = `active-${suffix}`
          yield* Effect.promise(async () => {
            await pool.query(
              "UPDATE project_import SET retained_until = now() - interval '1 day' WHERE id = $1",
              [uploaded.id]
            )
            await pool.query(
              "INSERT INTO project_import (id, organization_id, created_by, status, retained_until) VALUES ($1, $2, $3, 'importing', now() - interval '1 day')",
              [active, target.id, importer]
            )
          })
          yield* imports.expire()
          expect(
            yield* Effect.flip(imports.get(uploaded.id).pipe(asImporter))
          ).toMatchObject({ _tag: "NotFound" })
          expect(staged.some((key) => objects.has(key))).toBe(false)
          expect((yield* imports.get(active).pipe(asImporter)).status).toBe(
            "importing"
          )
        }).pipe(Effect.provide(layer()))
      })
    ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "marks an import failed and leaves no project behind when a step keeps failing",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
          yield* Effect.gen(function* () {
            yield* writeSource
            const imports = yield* ProjectImports.ProjectImports
            const uploaded = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            yield* fs.makeDirectory(`${root}/orgs/${target.slug}/projects`, {
              recursive: true
            })
            yield* fs.writeFileString(
              `${root}/orgs/${target.slug}/projects/broken`,
              "not a directory"
            )
            yield* imports
              .run(uploaded.id, {
                name: "Broken",
                slug: "broken",
                key: decodeKey("BRK"),
                people: []
              })
              .pipe(asImporter)
            const finished = yield* imports.get(uploaded.id).pipe(
              asImporter,
              Effect.repeat({
                while: (current) => current.status === "importing",
                schedule: Schedule.spaced("20 millis")
              }),
              Effect.timeout("10 seconds")
            )
            expect(finished.status).toBe("failed")
            yield* Effect.exit(
              ProjectImports.ProjectImportWorkflow.execute({
                importId: uploaded.id,
                attempt: 1
              })
            )
            const rows = yield* Effect.promise(() =>
              pool.query(
                "SELECT id FROM project_index WHERE organization_id = $1 AND slug = 'broken'",
                [target.id]
              )
            )
            expect(rows.rows).toEqual([])
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live.each(["fail", "cancel", "expire"] as const)(
    "%s leaves another project's folder intact when the destination id is absent",
    (operation) =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({
            prefix: "pp-import-owner-"
          })
          yield* Effect.gen(function* () {
            const imports = yield* ProjectImports.ProjectImports
            const importId = randomUUID()
            const slug = `reused-${operation}`
            const dir = `${root}/orgs/${target.slug}/projects/${slug}`
            yield* fs.makeDirectory(dir, { recursive: true })
            yield* fs.writeFileString(`${dir}/project.md`, "Live project")
            yield* Effect.promise(async () => {
              await pool.query(
                "INSERT INTO project_index (id, organization_id, slug, key, name, icon, color, created_by) VALUES ($1, $2, $3, $4, 'Reused', 'folder', '#000000', $5)",
                [
                  randomUUID(),
                  target.id,
                  slug,
                  `R${operation.toUpperCase()}`,
                  importer
                ]
              )
              await pool.query(
                "INSERT INTO project_import (id, organization_id, created_by, status, attempt, destination_project_id, destination_project_slug, retained_until) VALUES ($1, $2, $3, $4, 1, $5, $6, now() - interval '1 day')",
                [
                  importId,
                  target.id,
                  importer,
                  operation === "fail" ? "importing" : "failed",
                  randomUUID(),
                  slug
                ]
              )
            })
            if (operation === "fail") yield* imports.steps.fail(importId, 1)
            else if (operation === "cancel")
              yield* imports.cancel(importId).pipe(asImporter)
            else yield* imports.expire()
            expect(yield* fs.readFileString(`${dir}/project.md`)).toBe(
              "Live project"
            )
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "rejects repeated file paths even when they span document batches",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({
            prefix: "pp-import-duplicate-"
          })
          yield* Effect.gen(function* () {
            yield* writeSource
            const imports = yield* ProjectImports.ProjectImports
            const uploaded = yield* imports
              .upload(yield* exported)
              .pipe(asImporter)
            const {
              rows: [row]
            } = yield* Effect.promise(() =>
              pool.query<{ manifest: string }>(
                "SELECT manifest::text AS manifest FROM project_import WHERE id = $1",
                [uploaded.id]
              )
            )
            yield* imports.cancel(uploaded.id).pipe(asImporter)
            const encoder = new TextEncoder()
            const repeated = {
              name: "project/project.md",
              bytes: encoder.encode("Source project")
            }
            const archive = tarGz(
              Stream.fromIterable([
                {
                  name: "manifest.json",
                  bytes: encoder.encode(row.manifest)
                },
                repeated,
                ...Array.from({ length: 50 }, (_, i) => ({
                  name: `project/notes/${i}.md`,
                  bytes: encoder.encode(`Note ${i}`)
                })),
                repeated
              ])
            )
            const error = yield* Effect.flip(
              imports.upload(archive).pipe(asImporter)
            )
            expect(error).toMatchObject({
              _tag: "ProjectImportInvalid",
              kind: "unexpected_entry"
            })
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )

  it.live(
    "refuses a file from a newer export format, naming both versions",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          root = yield* fs.makeTempDirectoryScoped({ prefix: "pp-import-" })
          yield* Effect.gen(function* () {
            const imports = yield* ProjectImports.ProjectImports
            const archive = tarGz(
              Stream.make({
                name: "manifest.json",
                bytes: new TextEncoder().encode('{"formatVersion":99}')
              })
            )
            const error = yield* Effect.flip(
              imports.upload(archive).pipe(asImporter)
            )
            expect(error).toMatchObject({
              _tag: "ImportFormatUnsupported",
              fileVersion: 99,
              supportedVersion: 1
            })
          }).pipe(Effect.provide(layer()))
        })
      ).pipe(Effect.provide(Layer.merge(BunServices.layer, BunCrypto.layer)))
  )
})
