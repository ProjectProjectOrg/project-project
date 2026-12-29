// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { it } from "@effect/vitest"
import { migrationsFolder } from "@pp/db"
import { CurrentUser, OrgScope, ProjectScope } from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import * as Access from "../access/Access"
import { testUser } from "../access/testing"
import { asUser } from "../activity/testing"
import * as Projects from "./Projects"
import { projectsOnPostgres } from "./projectsOnPostgres"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)("project catalog", () => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  const slugs = ["oldest", "middle", "newest"].map(
    (name) => `${name}-${organizationId}`
  )
  let pool: Pool
  let layer: ReturnType<typeof projectsOnPostgres>

  const inOrg = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideServiceEffect(
        OrgScope,
        Effect.flatMap(Access.Access, (access) =>
          access.org(organizationId)
        ).pipe(Effect.provideService(CurrentUser, testUser(userId)))
      ),
      asUser(userId),
      Effect.provide(layer)
    )

  const inProject = <A, E, R>(slug: string, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideServiceEffect(
        ProjectScope,
        Effect.flatMap(Access.Access, (access) =>
          access.project(organizationId, slug)
        ).pipe(Effect.provideService(CurrentUser, testUser(userId)))
      ),
      asUser(userId),
      Effect.provide(layer)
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
    await pool.query(
      'INSERT INTO "user" (id,name,email,created_at,updated_at) VALUES ($1,$1,$2,now(),now())',
      [userId, `${userId}@example.test`]
    )
    await pool.query(
      "INSERT INTO organization (id,name,slug,created_at) VALUES ($1,$1,$1,now())",
      [organizationId]
    )
    await pool.query(
      "INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ($1,$2,$3,'member',now())",
      [randomUUID(), organizationId, userId]
    )
    for (const [index, slug] of slugs.entries()) {
      const projectId = randomUUID()
      await pool.query(
        "INSERT INTO project_index (id,slug,organization_id,key,name,icon,color,created_by,created_at) VALUES ($1,$2,$3,$4,$2,'folder','#3b82f6',$5,$6)",
        [
          projectId,
          slug,
          organizationId,
          `C${index}`,
          userId,
          DateTime.toDateUtc(
            DateTime.makeUnsafe(`2026-01-0${index + 1}T00:00:00Z`)
          )
        ]
      )
      await pool.query(
        "INSERT INTO project_member (project_id,organization_id,user_id,role_id) VALUES ($1,$2,$3,'pm')",
        [projectId, organizationId, userId]
      )
    }
    layer = projectsOnPostgres(databaseUrl, [userId])
  })

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM organization WHERE id=$1", [organizationId])
      await pool.query('DELETE FROM "user" WHERE id=$1', [userId])
      await pool.end()
    }
  })

  it.effect("pages projects newest first", () =>
    Effect.gen(function* () {
      const first = yield* inOrg(
        Effect.flatMap(Projects.Projects, (projects) =>
          projects.listPaged(undefined, 2)
        )
      )
      const all = yield* inOrg(
        Effect.flatMap(Projects.Projects, (projects) =>
          projects.listPaged(undefined, 10)
        )
      )
      expect(first.items.map((project) => project.slug)).toEqual([
        slugs[2],
        slugs[1]
      ])
      expect(first.nextCursor).not.toBeNull()
      expect(all.items.map((project) => project.slug)).toEqual(
        slugs.toReversed()
      )
      expect(all.nextCursor).toBeNull()
    })
  )

  it.effect("records a setup step and keeps the others", () =>
    Effect.gen(function* () {
      const dismissedAt = DateTime.toDateUtc(
        DateTime.makeUnsafe("2026-10-01T00:00:00Z")
      )
      const detail = yield* inProject(
        slugs[0],
        Effect.flatMap(Projects.Projects, (projects) =>
          projects.updateSetup({ invitePeopleDismissedAt: dismissedAt })
        )
      )
      expect(detail.setup).toEqual({
        workflowReviewedAt: null,
        invitePeopleDismissedAt: dismissedAt,
        connectGithubDismissedAt: null
      })
    })
  )
})
