// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive } from "@pp/db"
import { Db } from "@pp/db"
import { projectIndex } from "@pp/db/schema"
import {
  makeJiraCleanupCommands,
  makeJiraMigrationCleanupWorkflow
} from "@pp/integration-jira/CleanupWorkflow"
import * as MigrationArtifacts from "@pp/integration-jira/MigrationArtifacts"
import * as MigrationProjection from "@pp/integration-jira/MigrationProjection"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as S3Storage from "@pp/server-core/storage/S3Storage"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { ConfigProvider, Effect, Layer, Redacted } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { makeJiraCleanupActivities } from "./CleanupLive"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)("Jira cleanup operations", () => {
  let pool: Pool
  const owners: Array<Readonly<{ organizationId: string; userId: string }>> = []

  beforeAll(async () => {
    const url = new URL(databaseUrl!)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    )
      throw new Error("Isolated database required")
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: `${import.meta.dirname}/../../../../packages/db/src/migrations`
    })
  })

  afterAll(async () => {
    for (const owner of owners) {
      await pool.query('delete from "organization" where id = $1', [
        owner.organizationId
      ])
      await pool.query('delete from "user" where id = $1', [owner.userId])
    }
    await pool.end()
  })

  it.effect(
    "resets a hidden import and replays discard after projection deletion",
    () =>
      Effect.gen(function* () {
        const owner = { organizationId: randomUUID(), userId: randomUUID() }
        owners.push(owner)
        yield* Effect.promise(() =>
          pool.query(
            'insert into "user" (id,name,email,email_verified,created_at,updated_at) values ($1,$2,$3,false,now(),now())',
            [owner.userId, "Ada", `${owner.userId}@example.test`]
          )
        )
        yield* Effect.promise(() =>
          pool.query(
            'insert into "organization" (id,name,slug,created_at) values ($1,$2,$3,now())',
            [owner.organizationId, "Example", owner.organizationId]
          )
        )
        const removedObjects: Array<string> = []
        const removedDirectories: Array<string> = []
        const removedPrefixes: Array<string> = []
        const connection = {
          endpoint: "https://test.invalid",
          bucket: "test",
          region: "auto",
          keyPrefix: null,
          forcePathStyle: true,
          accessKeyId: "test",
          secretAccessKey: "test"
        }
        const fakes = Layer.mergeAll(
          Layer.succeed(
            OrgStorage.OrgStorage,
            OrgStorage.OrgStorage.of({
              getStatus: () => Effect.die("unused"),
              connect: () => Effect.die("unused"),
              disconnect: () => Effect.die("unused"),
              requireConnection: () => Effect.succeed(connection)
            })
          ),
          Layer.succeed(
            S3Storage.S3Storage,
            S3Storage.S3Storage.of({
              putObject: () => Effect.die("unused"),
              getObject: () => Effect.die("unused"),
              listObjectKeys: () => Effect.die("unused"),
              deleteObject: (_, key) =>
                Effect.sync(() => {
                  removedObjects.push(key)
                }),
              presignPut: () => Effect.die("unused"),
              presignGet: () => Effect.die("unused"),
              headObject: () => Effect.die("unused"),
              checkConnection: () => Effect.die("unused")
            })
          ),
          Layer.succeed(
            ProjectDocs.ProjectDocs,
            ProjectDocs.ProjectDocs.of({
              read: () => Effect.die("unused"),
              write: () => Effect.die("unused"),
              readRaw: () => Effect.die("unused"),
              markSystem: () => Effect.die("unused"),
              systemRole: () => Effect.die("unused"),
              removeDir: (_orgSlug, slug) =>
                Effect.sync(() => {
                  removedDirectories.push(slug)
                })
            })
          ),
          Layer.succeed(
            MigrationArtifacts.JiraMigrationArtifacts,
            MigrationArtifacts.JiraMigrationArtifacts.of({
              writeJson: () => Effect.die("unused"),
              readJson: () => Effect.die("unused"),
              verify: () => Effect.die("unused"),
              listPrefix: () => Effect.die("unused"),
              deletePrefix: (_orgSlug, prefix) =>
                Effect.sync(() => {
                  removedPrefixes.push(prefix)
                })
            })
          )
        )
        const pg = PgClient.layer({ url: Redacted.make(databaseUrl!) })
        const layer = Layer.mergeAll(
          MigrationProjection.layer.pipe(Layer.provideMerge(DbLive)),
          fakes
        ).pipe(
          Layer.provideMerge(
            Markdown.layer.pipe(
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ PROJECTS_DIR: "/tmp" })
                )
              )
            )
          ),
          Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)),
          Layer.provideMerge(pg),
          Layer.orDie
        )
        const result = yield* Effect.gen(function* () {
          const projection = yield* MigrationProjection.JiraMigrationProjection
          const db = yield* Db
          const created = yield* projection.ensureCreated({
            ...owner,
            requestId: randomUUID(),
            executionId: randomUUID(),
            source: {
              cloudId: "cloud",
              siteName: "Example",
              siteUrl: "https://example.atlassian.net",
              projectId: "10000",
              projectKey: "APP",
              projectName: "Application"
            }
          })
          const projectId = randomUUID()
          const slug = `hidden-${randomUUID()}`
          const fence = {
            migrationId: created.id,
            workflowExecutionId: created.workflowExecutionId!,
            workflowAttempt: created.workflowAttempt
          }
          yield* Effect.promise(() =>
            pool.query(
              "insert into project_index (id,slug,organization_id,key,name,icon,color,created_by,published_at) values ($1,$2,$3,$4,$5,$6,$7,$8,null)",
              [
                projectId,
                slug,
                owner.organizationId,
                "APP",
                "Hidden",
                "📦",
                "#777777",
                owner.userId
              ]
            )
          )
          yield* Effect.promise(() =>
            pool.query(
              "insert into attachment_index (id,organization_id,org_slug,project_id,object_key,filename,content_type,byte_size,status,uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
              [
                "attachment-" + randomUUID(),
                owner.organizationId,
                owner.organizationId,
                projectId,
                "copied-object",
                "file.txt",
                "text/plain",
                4,
                "pending",
                owner.userId
              ]
            )
          )
          yield* projection.advance(fence, {
            status: "ready",
            destinationProjectId: projectId,
            destinationProjectSlug: slug
          })
          const ready = yield* projection.owned(owner, created.id)
          const activities = yield* makeJiraCleanupActivities
          const cleanupLayer = makeJiraMigrationCleanupWorkflow(
            activities
          ).pipe(Layer.provideMerge(WorkflowEngine.layerMemory))
          const resetResult = yield* Effect.gen(function* () {
            const commands = yield* makeJiraCleanupCommands
            const command = {
              ...fence,
              expectedRevision: ready.revision,
              mode: "reset_import" as const
            }
            const cleanupExecutionId = yield* commands.start(command)
            return yield* commands.awaitReset({
              ...command,
              cleanupExecutionId
            })
          }).pipe(Effect.provide(cleanupLayer))
          expect(resetResult.revision).toBeGreaterThan(ready.revision)
          const reset = yield* projection.owned(owner, created.id)
          yield* projection.recordFailure(fence, {
            reason: "discard-after-reset"
          })
          const failed = yield* projection.owned(owner, created.id)
          const discard = {
            migrationId: created.id,
            mode: "discard" as const,
            cleanupGeneration: failed.revision + 1
          }
          expect(yield* activities.claim(discard, "discard-execution")).toBe(
            true
          )
          yield* activities.deletePrivateStaging(discard, "discard-execution")
          yield* activities.complete(discard, "discard-execution")
          yield* activities.complete(discard, "discard-execution")
          return {
            migrationId: created.id,
            slug,
            row: reset,
            remainingProject: yield* db.select().from(projectIndex)
          }
        }).pipe(Effect.provide(Layer.merge(layer, WorkflowEngine.layerMemory)))
        expect(result.row.destinationProjectId).toBeNull()
        expect(result.row.cleanupExecutionId).toBeNull()
        expect(
          result.remainingProject.some(
            (project) => project.slug === result.slug
          )
        ).toBe(false)
        expect(removedObjects).toEqual(["copied-object"])
        expect(removedDirectories).toEqual([result.slug])
        expect(removedPrefixes).toEqual([
          `migrations/jira/${result.migrationId}/`
        ])
      })
  )
})
