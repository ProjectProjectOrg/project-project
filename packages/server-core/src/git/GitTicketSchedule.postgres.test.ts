// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder } from "@pp/db"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import { Pool } from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect } from "vitest"

import * as GitTicketSchedule from "./GitTicketSchedule"
import { SYNC_PRIORITY } from "./syncSchedule"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)("GitTicketSchedule", () => {
  const organizationIds: Array<string> = []
  let projectIds: Array<string> = []
  let pool: Pool
  let layer: Layer.Layer<GitTicketSchedule.GitTicketSchedule>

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
    layer = GitTicketSchedule.layer.pipe(
      Layer.provide(
        DbLive.pipe(
          Layer.provideMerge(
            PgClient.layer({ url: Redacted.make(databaseUrl) })
          )
        )
      ),
      Layer.orDie
    )
  })

  beforeEach(async () => {
    const organizationId = `ticket-sync-${randomUUID()}`
    const linkId = randomUUID()
    projectIds = [randomUUID(), randomUUID()]
    organizationIds.push(organizationId)
    await pool.query(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ($1,$1,$1,now())",
      [organizationId]
    )
    await pool.query(
      "INSERT INTO project_index (id,slug,organization_id,key,name,icon,color,created_by) VALUES ($1,'connected',$3,'C','C','folder','blue','test'),($2,'unconnected',$3,'U','U','folder','blue','test')",
      [projectIds[0], projectIds[1], organizationId]
    )
    await pool.query(
      "INSERT INTO organization_integration (id,organization_id,provider,status) VALUES ($1,$2,'github','active')",
      [linkId, organizationId]
    )
    await pool.query(
      "INSERT INTO project_integration_link (id,project_id,organization_id,organization_integration_id,provider,status) VALUES ($1,$2,$3,$1,'github','active')",
      [linkId, projectIds[0], organizationId]
    )
    await pool.query(
      `INSERT INTO ticket_index (organization_id,project_id,ticket_id,title,status,priority,rank,branch,pr,pr_state,last_transitioned_pr,archived_at,created_by,created_at,updated_at) VALUES
        ($1,$2,'C-1','Open','todo','med','a','feat/C-1',1,'open',null,null,'test',now(),now()),
        ($1,$2,'C-2','Branch','todo','med','b','feat/C-2',null,null,null,null,'test',now(),now()),
        ($1,$2,'C-3','Landed','done','med','c','feat/C-3',3,'merged',3,null,'test',now(),now()),
        ($1,$2,'C-4','Archived','todo','med','d','feat/C-4',null,null,null,now(),'test',now(),now()),
        ($1,$2,'C-5','No branch','todo','med','e',null,null,null,null,null,'test',now(),now()),
        ($1,$3,'U-1','Unconnected','todo','med','a','feat/U-1',null,null,null,null,'test',now(),now())`,
      [organizationId, projectIds[0], projectIds[1]]
    )
  })

  afterAll(async () => {
    if (pool) {
      try {
        await pool.query(
          "DELETE FROM ticket_index WHERE organization_id = ANY($1)",
          [organizationIds]
        )
        await pool.query("DELETE FROM organization WHERE id = ANY($1)", [
          organizationIds
        ])
      } finally {
        await pool.end()
      }
    }
  })

  const dueIds = Effect.gen(function* () {
    const schedule = yield* GitTicketSchedule.GitTicketSchedule
    const projects = yield* schedule.due(1000)
    return projects
      .filter((project) => projectIds.includes(project.projectId))
      .flatMap((project) => project.ticketIds)
  })

  const check = (
    ticketId: string,
    load: GitTicketSchedule.TicketCheck["load"],
    changed = false
  ) => ({ ticketId, load, changed, failed: false, retryAt: null })

  it.live(
    "lists unsettled tickets of connected projects that were never checked",
    () =>
      Effect.gen(function* () {
        expect((yield* dueIds).toSorted()).toEqual(["C-1", "C-2"])
      }).pipe(Effect.provide(layer))
  )

  it.live(
    "waits a ticket's own cadence after a check and never checks a settled one again",
    () =>
      Effect.gen(function* () {
        const schedule = yield* GitTicketSchedule.GitTicketSchedule
        yield* schedule.record(projectIds[0], yield* DateTime.nowAsDate, [
          check("C-1", "open_pull_request", true),
          check("C-2", "settled")
        ])
        expect(yield* dueIds).toEqual([])
        const { rows } = yield* Effect.promise(() =>
          pool.query<{ ticket_id: string; minutes: number | null }>(
            "SELECT ticket_id, extract(epoch FROM next_check_at - now()) / 60 AS minutes FROM github_ticket_sync WHERE project_id = $1 ORDER BY ticket_id",
            [projectIds[0]]
          )
        )
        expect(Math.round(Number(rows[0]?.minutes))).toBe(1)
        expect(rows[1]?.minutes).toBeNull()
      }).pipe(Effect.provide(layer))
  )

  it.live("makes a ticket due at once and puts user actions first", () =>
    Effect.gen(function* () {
      const schedule = yield* GitTicketSchedule.GitTicketSchedule
      const startedAt = yield* DateTime.nowAsDate
      yield* schedule.record(projectIds[0], startedAt, [
        check("C-1", "settled"),
        check("C-2", "settled"),
        check("C-3", "settled")
      ])
      yield* schedule.markDue(projectIds[0], ["C-2"], SYNC_PRIORITY.webhook)
      yield* schedule.markDue(projectIds[0], ["C-3"], SYNC_PRIORITY.user)
      yield* schedule.markDue(projectIds[0], ["missing"], SYNC_PRIORITY.user)
      expect(yield* dueIds).toEqual(["C-3", "C-2"])
    }).pipe(Effect.provide(layer))
  )

  it.live("keeps a ticket due when it is made due during its check", () =>
    Effect.gen(function* () {
      const schedule = yield* GitTicketSchedule.GitTicketSchedule
      const startedAt = DateTime.toDate(
        DateTime.subtract(yield* DateTime.now, { seconds: 5 })
      )
      yield* schedule.markDue(projectIds[0], ["C-1"], SYNC_PRIORITY.webhook)
      yield* schedule.record(projectIds[0], startedAt, [
        check("C-1", "settled"),
        check("C-2", "settled")
      ])
      expect(yield* dueIds).toEqual(["C-1"])
    }).pipe(Effect.provide(layer))
  )

  it.live(
    "lists a landed ticket whose stack still has an unfinished layer",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          pool.query(
            "INSERT INTO ticket_branch (project_id,ticket_id,branch,position,pr,pr_state,landed) VALUES ($1,'C-3','feat/C-3-ui',0,4,'open',false)",
            [projectIds[0]]
          )
        )
        expect((yield* dueIds).toSorted()).toEqual(["C-1", "C-2", "C-3"])
      }).pipe(Effect.provide(layer))
  )

  it.live(
    "lists a ticket with a deleted branch whose merge hasn't landed",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          pool.query(
            "INSERT INTO ticket_index (organization_id,project_id,ticket_id,title,status,priority,rank,branch,pr,pr_state,branch_deleted_at,created_by,created_at,updated_at) SELECT organization_id,project_id,'C-6','Merged into a base','todo','med','f','feat/C-6',6,'merged',now(),'test',now(),now() FROM ticket_index WHERE project_id = $1 AND ticket_id = 'C-1'",
            [projectIds[0]]
          )
        )
        expect((yield* dueIds).toSorted()).toEqual(["C-1", "C-2", "C-6"])
      }).pipe(Effect.provide(layer))
  )

  it.live("a forgotten ticket is due again while it is unsettled", () =>
    Effect.gen(function* () {
      const schedule = yield* GitTicketSchedule.GitTicketSchedule
      yield* schedule.record(projectIds[0], yield* DateTime.nowAsDate, [
        check("C-1", "settled"),
        check("C-2", "settled")
      ])
      expect(yield* dueIds).toEqual([])
      yield* schedule.forget(projectIds[0], ["C-1"])
      expect(yield* dueIds).toEqual(["C-1"])
    }).pipe(Effect.provide(layer))
  )

  it.live("postpones tickets until a given time", () =>
    Effect.gen(function* () {
      const schedule = yield* GitTicketSchedule.GitTicketSchedule
      const until = DateTime.toDate(
        DateTime.add(yield* DateTime.now, { minutes: 30 })
      )
      yield* schedule.postpone(projectIds[0], ["C-1", "C-2"], until)
      expect(yield* dueIds).toEqual([])
    }).pipe(Effect.provide(layer))
  )
})
