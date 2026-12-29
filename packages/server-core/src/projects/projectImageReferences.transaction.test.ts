// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { migrationsFolder } from "@pp/db"
import { DbLive } from "@pp/db"
import { Db } from "@pp/db"
import { relations } from "@pp/db/schema"
import {
  attachmentIndex,
  attachmentReference,
  organization
} from "@pp/db/schema"
import { projectIndex } from "@pp/db/schema"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { DateTime, Effect, Layer, Redacted } from "effect"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { replaceProjectImageReference } from "./projectImageReferences"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)(
  "replaceProjectImageReference transactional pairing",
  () => {
    const orgId = randomUUID()
    const orgSlug = `org-${orgId.slice(0, 8)}`
    const projectSlug = `project-${orgId.slice(0, 8)}`
    const projectId = randomUUID()
    const oldAttachmentId = randomUUID()
    const newAttachmentId = randomUUID()
    const pdfAttachmentId = randomUUID()

    let pool: Pool
    const dbLayer = DbLive.pipe(
      Layer.provide(PgClient.layer({ url: Redacted.make(databaseUrl!) }))
    )

    beforeAll(async () => {
      if (!databaseUrl) throw new Error("Test database URL is required")
      const url = new URL(databaseUrl)
      if (
        !["127.0.0.1", "localhost"].includes(url.hostname) ||
        !url.pathname.startsWith("/projectproject_effect_v4_")
      ) {
        throw new Error(
          "Database compatibility tests require an isolated local test database"
        )
      }
      pool = new Pool({ connectionString: databaseUrl })
      await migrate(drizzle({ client: pool }), {
        migrationsFolder
      })
      const promiseDb = drizzle({ client: pool, relations })
      await promiseDb.insert(organization).values({
        id: orgId,
        name: "Test org",
        slug: orgSlug,
        createdAt: DateTime.toDate(DateTime.makeUnsafe("2026-09-10T00:00:00Z"))
      })
      await promiseDb.insert(projectIndex).values({
        id: projectId,
        slug: projectSlug,
        organizationId: orgId,
        key: "TST",
        name: "Test project",
        icon: "🧪",
        color: "gray",
        createdBy: "user-1"
      })
      await promiseDb.insert(attachmentIndex).values([
        {
          id: oldAttachmentId,
          organizationId: orgId,
          orgSlug,
          projectId,
          objectKey: "old.png",
          filename: "old.png",
          contentType: "image/png",
          byteSize: 10,
          status: "live",
          uploadedBy: "user-1"
        },
        {
          id: newAttachmentId,
          organizationId: orgId,
          orgSlug,
          projectId,
          objectKey: "new.png",
          filename: "new.png",
          contentType: "image/png",
          byteSize: 10,
          status: "live",
          uploadedBy: "user-1"
        },
        {
          id: pdfAttachmentId,
          organizationId: orgId,
          orgSlug,
          projectId,
          objectKey: "spec.pdf",
          filename: "spec.pdf",
          contentType: "application/pdf",
          byteSize: 10,
          status: "orphaned",
          uploadedBy: "user-1"
        }
      ])
      await promiseDb.insert(attachmentReference).values({
        organizationId: orgId,
        projectId,
        attachmentId: oldAttachmentId,
        holderKind: "project_image",
        holderId: "icon"
      })
    })

    afterAll(async () => {
      if (pool) {
        await pool.query('DELETE FROM "organization" WHERE id = $1', [orgId])
        await pool.end()
      }
    })

    it.effect(
      "rolls back the first slot write when the second slot write fails",
      () =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            Effect.gen(function* () {
              const db = yield* Db
              return yield* db.transaction(() =>
                Effect.gen(function* () {
                  yield* replaceProjectImageReference(db, {
                    organizationId: orgId,
                    projectId,
                    slot: "icon",
                    attachmentId: newAttachmentId
                  })
                  yield* replaceProjectImageReference(db, {
                    organizationId: orgId,
                    projectId,
                    slot: "icon_source",
                    attachmentId: randomUUID()
                  })
                })
              )
            }).pipe(Effect.provide(dbLayer))
          )
          expect(exit._tag).toBe("Failure")

          const readDb = drizzle({ client: pool, relations })
          const iconRows = yield* Effect.promise(() =>
            readDb
              .select()
              .from(attachmentReference)
              .where(
                and(
                  eq(attachmentReference.projectId, projectId),
                  eq(attachmentReference.holderKind, "project_image"),
                  eq(attachmentReference.holderId, "icon")
                )
              )
          )
          expect(iconRows[0]?.attachmentId).toBe(oldAttachmentId)

          const oldAttachment = yield* Effect.promise(() =>
            readDb
              .select()
              .from(attachmentIndex)
              .where(eq(attachmentIndex.id, oldAttachmentId))
          )
          expect(oldAttachment[0]?.status).toBe("live")
          expect(oldAttachment[0]?.orphanedAt).toBeNull()

          const newAttachment = yield* Effect.promise(() =>
            readDb
              .select()
              .from(attachmentIndex)
              .where(eq(attachmentIndex.id, newAttachmentId))
          )
          expect(newAttachment[0]?.status).toBe("live")

          const iconSourceRows = yield* Effect.promise(() =>
            readDb
              .select()
              .from(attachmentReference)
              .where(
                and(
                  eq(attachmentReference.projectId, projectId),
                  eq(attachmentReference.holderKind, "project_image"),
                  eq(attachmentReference.holderId, "icon_source")
                )
              )
          )
          expect(iconSourceRows).toHaveLength(0)
        })
    )

    it.effect("refuses a file that is not a raster image", () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Effect.gen(function* () {
            const db = yield* Db
            return yield* replaceProjectImageReference(db, {
              organizationId: orgId,
              projectId,
              slot: "banner",
              attachmentId: pdfAttachmentId
            })
          }).pipe(Effect.provide(dbLayer))
        )
        expect(exit).toMatchObject({
          _tag: "Failure",
          cause: { reasons: [{ error: { _tag: "NotFound" } }] }
        })
      })
    )
  }
)
