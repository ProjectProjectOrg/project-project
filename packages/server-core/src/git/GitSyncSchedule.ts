import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  githubProjectSync,
  organization,
  projectIndex,
  projectIntegrationLink
} from "@pp/db/schema"
import type { GitStatesResponse } from "@pp/shared"
import { and, asc, eq, exists, isNull, lte, or, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

import { nextSyncAt, type SyncLoad } from "./syncSchedule"

export type SyncStatus = Pick<
  GitStatesResponse,
  "tokenStatus" | "repoStatus" | "refreshStatus" | "retryAt"
>

export type DueProject = Readonly<{
  projectId: string
  organizationId: string
  orgSlug: string
  slug: string
}>

export type SyncOutcome = Readonly<{
  startedAt: Date
  status: SyncStatus
  load: SyncLoad
  changed: boolean
}>

const failed = (status: SyncStatus) =>
  status.tokenStatus !== "ok" ||
  status.repoStatus === "gone" ||
  status.refreshStatus === "stale" ||
  status.refreshStatus === "rate_limited"

export class GitSyncSchedule extends Context.Service<
  GitSyncSchedule,
  Readonly<{
    requestSync: (
      projectIds: ReadonlyArray<string>,
      options?: Readonly<{ activity: boolean }>
    ) => Effect.Effect<void>
    due: (limit: number) => Effect.Effect<ReadonlyArray<DueProject>>
    recordSync: (projectId: string, outcome: SyncOutcome) => Effect.Effect<void>
    recordFailure: (projectId: string) => Effect.Effect<void>
    status: (projectId: string) => Effect.Effect<SyncStatus | null>
  }>
>()("@pp/server-core/git/GitSyncSchedule") {}

const make = Effect.gen(function* () {
  const db = yield* Db

  const current = (projectId: string) =>
    db
      .select()
      .from(githubProjectSync)
      .where(eq(githubProjectSync.projectId, projectId))
      .pipe(
        Effect.map((rows) => rows[0] ?? null),
        Effect.orDie
      )

  const requestSync = Effect.fn("GitSyncSchedule.requestSync")(function* (
    projectIds: ReadonlyArray<string>,
    options: Readonly<{ activity: boolean }> = { activity: true }
  ) {
    if (projectIds.length === 0) return
    const now = yield* DateTime.nowAsDate
    yield* db
      .insert(githubProjectSync)
      .values(
        [...new Set(projectIds)].map((projectId) => ({
          projectId,
          nextSyncAt: now,
          lastActivityAt: options.activity ? now : null,
          requestedAt: now
        }))
      )
      .onConflictDoUpdate({
        target: githubProjectSync.projectId,
        set: {
          nextSyncAt: sql`least(${githubProjectSync.nextSyncAt}, excluded.next_sync_at)`,
          requestedAt: sql`excluded.requested_at`,
          lastActivityAt: options.activity
            ? sql`excluded.last_activity_at`
            : sql`${githubProjectSync.lastActivityAt}`
        }
      })
      .pipe(Effect.orDie)
  })

  const due = Effect.fn("GitSyncSchedule.due")(function* (limit: number) {
    const now = yield* DateTime.nowAsDate
    return yield* db
      .select({
        projectId: projectIndex.id,
        organizationId: projectIndex.organizationId,
        orgSlug: organization.slug,
        slug: projectIndex.slug
      })
      .from(projectIndex)
      .innerJoin(
        organization,
        and(
          eq(organization.id, projectIndex.organizationId),
          isNull(organization.deletedAt)
        )
      )
      .leftJoin(
        githubProjectSync,
        eq(githubProjectSync.projectId, projectIndex.id)
      )
      .where(
        and(
          exists(
            db
              .select({ one: sql`1` })
              .from(projectIntegrationLink)
              .where(
                and(
                  eq(projectIntegrationLink.projectId, projectIndex.id),
                  eq(projectIntegrationLink.provider, "github"),
                  eq(projectIntegrationLink.status, "active")
                )
              )
          ),
          publishedProject(),
          or(
            isNull(githubProjectSync.projectId),
            lte(githubProjectSync.nextSyncAt, now)
          )
        )
      )
      .orderBy(
        sql`${githubProjectSync.nextSyncAt} asc nulls first`,
        asc(projectIndex.id)
      )
      .limit(limit)
      .pipe(Effect.orDie)
  })

  const write = (
    projectId: string,
    values: Omit<typeof githubProjectSync.$inferInsert, "projectId">
  ) =>
    db
      .insert(githubProjectSync)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: githubProjectSync.projectId, set: values })
      .pipe(Effect.orDie)

  const recordSync = Effect.fn("GitSyncSchedule.recordSync")(function* (
    projectId: string,
    outcome: SyncOutcome
  ) {
    const now = yield* DateTime.nowAsDate
    const previous = yield* current(projectId)
    const failures = failed(outcome.status) ? (previous?.failures ?? 0) + 1 : 0
    const lastActivityAt = outcome.changed
      ? now
      : (previous?.lastActivityAt ?? null)
    const retryAt =
      outcome.status.retryAt === undefined
        ? null
        : DateTime.toDate(DateTime.makeUnsafe(outcome.status.retryAt * 1000))
    const values = {
      nextSyncAt: nextSyncAt({
        now,
        load: outcome.load,
        lastActivityAt,
        failures,
        retryAt
      }),
      lastSyncedAt: now,
      lastActivityAt,
      failures,
      tokenStatus: outcome.status.tokenStatus,
      repoStatus: outcome.status.repoStatus,
      refreshStatus: outcome.status.refreshStatus ?? null,
      retryAt
    }
    yield* db
      .insert(githubProjectSync)
      .values({ projectId, ...values })
      .onConflictDoUpdate({
        target: githubProjectSync.projectId,
        set: {
          ...values,
          nextSyncAt: sql`case when greatest(${githubProjectSync.requestedAt}, ${githubProjectSync.lastActivityAt}) > ${outcome.startedAt.toISOString()}::timestamptz then ${githubProjectSync.nextSyncAt} else excluded.next_sync_at end`,
          lastActivityAt: sql`greatest(${githubProjectSync.lastActivityAt}, excluded.last_activity_at)`
        }
      })
      .pipe(Effect.orDie)
  })

  const recordFailure = Effect.fn("GitSyncSchedule.recordFailure")(function* (
    projectId: string
  ) {
    const now = yield* DateTime.nowAsDate
    const previous = yield* current(projectId)
    const failures = (previous?.failures ?? 0) + 1
    yield* write(projectId, {
      nextSyncAt: nextSyncAt({
        now,
        load: "settled",
        lastActivityAt: previous?.lastActivityAt ?? null,
        failures,
        retryAt: previous?.retryAt ?? null
      }),
      failures
    })
  })

  const status = Effect.fn("GitSyncSchedule.status")(function* (
    projectId: string
  ) {
    const row = yield* current(projectId)
    if (row === null || row.lastSyncedAt === null) return null
    const result: SyncStatus = {
      tokenStatus: row.tokenStatus,
      repoStatus: row.repoStatus
    }
    return Object.assign(
      result,
      row.refreshStatus === null ? null : { refreshStatus: row.refreshStatus },
      row.retryAt === null ? null : { retryAt: row.retryAt.getTime() / 1000 }
    )
  })

  return GitSyncSchedule.of({
    requestSync,
    due,
    recordSync,
    recordFailure,
    status
  })
})

export const layer = Layer.effect(GitSyncSchedule, make)
