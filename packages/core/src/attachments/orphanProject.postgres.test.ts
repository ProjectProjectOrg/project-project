// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { Db, DbLive, migrationsFolder } from "@pp/db"
import { projectIndex } from "@pp/db/schema"
import { OrgScope } from "@pp/shared"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { Pool } from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect } from "vitest"

import * as Access from "../access/Access"
import { orgScope } from "../access/testing"
import * as OrgStorage from "../storage/OrgStorage"
import * as S3Storage from "../storage/S3Storage"
import * as Attachments from "./Attachments"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

class RemovalFailed extends Schema.TaggedError<RemovalFailed>()(
  "RemovalFailed",
  {}
) {}

const deleteProject = (db: Db["Service"], projectId: string) =>
  db
    .delete(projectIndex)
    .where(eq(projectIndex.id, projectId))
    .pipe(Effect.orDie, Effect.asVoid)

describe.skipIf(!databaseUrl)("orphanProject", () => {
  const organizationIds: Array<string> = []
  let organizationId = ""
  const orgRow = (name: string) => `${organizationId}-${name}`
  let orgSlug = ""
  let doomed = ""
  let survivor = ""
  const objects = new Set<string>()
  let pool: Pool
  let layer: Layer.Layer<Attachments.Attachments | Db>

  const statuses = () =>
    Effect.promise(async () =>
      Object.fromEntries(
        (
          await pool.query<{ id: string; status: string }>(
            "SELECT id, status FROM attachment_index WHERE organization_id = $1",
            [organizationId]
          )
        ).rows.map((row) => [row.id, row.status])
      )
    )

  const insertLive = (id: string, projectId: string) =>
    pool.query(
      "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by) VALUES ($1, $2, $3, $4, $1, $1, 'image/png', 1, 'live', 'user-1')",
      [id, organizationId, orgSlug, projectId]
    )

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Test database URL is required")
    const url = new URL(databaseUrl)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    ) {
      throw new Error("Test requires an isolated local database")
    }
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    const db = DbLive.pipe(
      Layer.provideMerge(
        PgClient.layer({ url: Redacted.make(databaseUrl), maxConnections: 1 })
      )
    )
    layer = Attachments.layer.pipe(
      Layer.provideMerge(db),
      Layer.provide(Layer.mock(Access.Access, {})),
      Layer.provide(
        Layer.mock(OrgStorage.OrgStorage, {
          requireConnection: () =>
            Effect.succeed({
              endpoint: "https://s3.example.test",
              bucket: "bucket",
              region: "auto",
              keyPrefix: null,
              forcePathStyle: true,
              accessKeyId: "test",
              secretAccessKey: "test"
            })
        })
      ),
      Layer.provide(
        Layer.mock(S3Storage.S3Storage, {
          deleteObject: (_, key) => Effect.sync(() => void objects.delete(key))
        })
      ),
      Layer.orDie
    )
  })

  beforeEach(async () => {
    organizationId = randomUUID()
    organizationIds.push(organizationId)
    orgSlug = `orphan-${organizationId.slice(0, 8)}`
    doomed = randomUUID()
    survivor = randomUUID()
    await pool.query(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $1, $2, now())",
      [organizationId, orgSlug]
    )
    for (const [id, slug, key] of [
      [doomed, "doomed", "DOOM"],
      [survivor, "survivor", "SURV"]
    ]) {
      await pool.query(
        "INSERT INTO project_index (id, slug, organization_id, key, name, icon, color, created_by) VALUES ($1, $2, $3, $4, $2, 'x', '#000000', 'user-1')",
        [id, slug, organizationId, key]
      )
    }
    for (const [id, projectId] of [
      ["a1", doomed],
      ["a2", doomed],
      ["a3", survivor],
      ["a4", survivor],
      ["a5", doomed]
    ]) {
      await insertLive(`${organizationId}-${id}`, projectId)
    }
    await pool.query(
      "INSERT INTO attachment_reference (project_id, attachment_id, holder_kind, holder_id, organization_id) VALUES ($1, $2, 'project_image', 'banner', (SELECT organization_id FROM project_index WHERE id = $1))",
      [doomed, `${organizationId}-a2`]
    )
    await pool.query(
      "INSERT INTO attachment_reference (attachment_id, project_id, holder_kind, holder_id, organization_id) VALUES ($1, $2, 'ticket', 'DOOM-1', (SELECT organization_id FROM project_index WHERE id = $2)), ($3, $2, 'ticket', 'DOOM-1', (SELECT organization_id FROM project_index WHERE id = $2)), ($3, $4, 'ticket', 'SURV-1', (SELECT organization_id FROM project_index WHERE id = $4))",
      [`${organizationId}-a3`, doomed, `${organizationId}-a4`, survivor]
    )
  })

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM organization WHERE id = ANY($1)", [
        organizationIds
      ])
      await pool.end()
    }
  })

  it.effect("leaves everything live when the removal fails", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments.Attachments
      const error = yield* Effect.flip(
        attachments.orphanProject(orgSlug, "doomed", new RemovalFailed())
      )
      expect(error._tag).toBe("RemovalFailed")
      expect(Object.values(yield* statuses())).toStrictEqual([
        "live",
        "live",
        "live",
        "live",
        "live"
      ])
    }).pipe(Effect.provide(layer))
  )

  it.live(
    "orphans what the deleted project uploaded or used, and keeps what others still use",
    () =>
      Effect.gen(function* () {
        const attachments = yield* Attachments.Attachments
        const db = yield* Db
        let concurrentUpload: Promise<string> = Promise.resolve("not started")
        const result = yield* attachments.orphanProject(
          orgSlug,
          "doomed",
          Effect.sync(() => {
            concurrentUpload = insertLive(`${organizationId}-a6`, doomed).then(
              () => "inserted",
              () => "rejected"
            )
          }).pipe(
            Effect.andThen(Effect.sleep("100 millis")),
            Effect.andThen(deleteProject(db, doomed))
          )
        )
        expect(yield* Effect.promise(() => concurrentUpload)).toBe("rejected")
        const byId = yield* statuses()
        expect(result.orphaned).toBe(4)
        expect([
          byId[`${organizationId}-a1`],
          byId[`${organizationId}-a2`],
          byId[`${organizationId}-a3`],
          byId[`${organizationId}-a4`],
          byId[`${organizationId}-a5`],
          byId[`${organizationId}-a6`]
        ]).toStrictEqual([
          "orphaned",
          "orphaned",
          "orphaned",
          "live",
          "orphaned",
          undefined
        ])
      }).pipe(Effect.provide(layer))
  )
  it.live(
    "reaps expired uploads but preserves pending attachments owned by a hidden project",
    () =>
      Effect.gen(function* () {
        const hidden = randomUUID()
        const pending = `${organizationId}-hidden-pending`
        const expired = `${organizationId}-expired-pending`
        yield* Effect.promise(async () => {
          await pool.query(
            "INSERT INTO project_index (id, slug, organization_id, key, name, icon, color, created_by, published_at) VALUES ($1, 'hidden', $2, 'HID', 'Hidden', 'x', '#000000', 'user-1', null)",
            [hidden, organizationId]
          )
          for (const [id, projectId] of [
            [pending, hidden],
            [expired, survivor]
          ]) {
            objects.add(id)
            await pool.query(
              "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by, created_at) VALUES ($1, $2, $3, $4, $1, $1, 'image/png', 1, 'pending', 'user-1', now() - interval '1 day')",
              [id, organizationId, orgSlug, projectId]
            )
          }
        })
        const attachments = yield* Attachments.Attachments
        yield* attachments.reapOnce()
        expect(objects.has(pending)).toBe(true)
        expect(objects.has(expired)).toBe(false)
        expect((yield* statuses())[pending]).toBe("pending")
        expect((yield* statuses())[expired]).toBeUndefined()
      }).pipe(Effect.provide(layer))
  )

  it.live(
    "reaps pending uploads past their ttl and orphans past their grace, sparing the rest",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          for (const [name, status, createdAgo, orphanedAgo] of [
            ["fresh-pending", "pending", "1 minute", null],
            ["stale-pending", "pending", "2 hours", null],
            ["fresh-orphan", "orphaned", "30 days", "1 day"],
            ["stale-orphan", "orphaned", "30 days", "8 days"],
            ["unstamped-orphan", "orphaned", "30 days", null]
          ] as const) {
            objects.add(orgRow(name))
            await pool.query(
              "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by, created_at, orphaned_at) VALUES ($1, $2, $3, $4, $1, $1, 'image/png', 1, $5, 'user-1', now() - $6::interval, now() - $7::interval)",
              [
                orgRow(name),
                organizationId,
                orgSlug,
                survivor,
                status,
                createdAgo,
                orphanedAgo
              ]
            )
          }
        })
        const attachments = yield* Attachments.Attachments
        yield* attachments.reapOnce()
        const byId = yield* statuses()
        expect([
          byId[orgRow("fresh-pending")],
          byId[orgRow("stale-pending")],
          byId[orgRow("fresh-orphan")],
          byId[orgRow("stale-orphan")],
          byId[orgRow("unstamped-orphan")]
        ]).toStrictEqual([
          "pending",
          undefined,
          "orphaned",
          undefined,
          "orphaned"
        ])
      }).pipe(Effect.provide(layer))
  )

  it.effect(
    "charges a shared object's bytes once, to its live row, and leaves pending out",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          for (const [name, status, byteSize] of [
            ["shared-live", "live", 100],
            ["shared-orphan", "orphaned", 100],
            ["upload", "pending", 900]
          ] as const) {
            await pool.query(
              "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by) VALUES ($1, $2, $3, $4, $5, $1, 'image/png', $6, $7, 'user-1')",
              [
                `${organizationId}-${name}`,
                organizationId,
                orgSlug,
                survivor,
                name === "upload"
                  ? `${organizationId}-upload`
                  : `${organizationId}-shared`,
                byteSize,
                status
              ]
            )
          }
        })
        const attachments = yield* Attachments.Attachments
        const summary = yield* attachments
          .summarizeForOrg()
          .pipe(
            Effect.provideService(
              OrgScope,
              orgScope("owner", { organizationId, orgSlug })
            )
          )
        expect(summary).toStrictEqual({
          byStatus: [
            { status: "live", count: 6, bytes: 105 },
            { status: "orphaned", count: 1, bytes: 0 },
            { status: "pending", count: 1, bytes: 900 }
          ],
          count: 7,
          bytes: 105
        })
      }).pipe(Effect.provide(layer))
  )

  const insertImage = (id: string, status: "live" | "orphaned") =>
    Effect.promise(() =>
      pool.query(
        "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, orphaned_at, uploaded_by) VALUES ($1, $2, $3, $4, $1, $1, 'image/png', 1, $5, now(), 'user-1')",
        [id, organizationId, orgSlug, survivor, status]
      )
    )

  const statusOf = (id: string) =>
    Effect.promise(() =>
      pool.query<{ status: string }>(
        "SELECT status FROM attachment_index WHERE id = $1",
        [id]
      )
    ).pipe(Effect.map((result) => result.rows[0]?.status))

  const imageId = (suffix: string) =>
    `${organizationId.replaceAll("-", "").slice(0, 24).toUpperCase()}${suffix}`

  it.effect("makes an unreferenced upload live once a ticket uses it", () =>
    Effect.gen(function* () {
      const draft = imageId("D1")
      yield* insertImage(draft, "orphaned")
      const attachments = yield* Attachments.Attachments
      yield* attachments.reconcile(
        orgSlug,
        "survivor",
        { kind: "ticket", id: "SURV-2" },
        `![shot](/api/attachments/${orgSlug}/${draft})`
      )
      expect(yield* statusOf(draft)).toBe("live")
    }).pipe(Effect.provide(layer))
  )

  it.effect(
    "keeps an image live while another kind of holder still uses it",
    () =>
      Effect.gen(function* () {
        const shared = imageId("S1")
        yield* insertImage(shared, "live")
        const attachments = yield* Attachments.Attachments
        const markdown = `![shot](/api/attachments/${orgSlug}/${shared})`
        yield* attachments.reconcile(
          orgSlug,
          "survivor",
          { kind: "ticket", id: "SURV-3" },
          markdown
        )
        yield* attachments.reconcile(
          orgSlug,
          "survivor",
          { kind: "doc", id: "doc-1" },
          markdown
        )
        yield* attachments.reconcile(
          orgSlug,
          "survivor",
          { kind: "ticket", id: "SURV-3" },
          ""
        )
        expect(yield* statusOf(shared)).toBe("live")
        yield* attachments.reconcile(
          orgSlug,
          "survivor",
          { kind: "doc", id: "doc-1" },
          ""
        )
        expect(yield* statusOf(shared)).toBe("orphaned")
      }).pipe(Effect.provide(layer))
  )
})
