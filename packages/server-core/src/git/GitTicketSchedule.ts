import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  githubTicketSync,
  organization,
  projectIndex,
  projectIntegrationLink,
  ticketBranch,
  ticketIndex
} from "@pp/db/schema"
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql
} from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

import {
  nextTicketCheckAt,
  SYNC_PRIORITY,
  ticketPriority,
  type SyncPriority,
  type TicketLoad
} from "./syncSchedule"

export type DueTicketProject = Readonly<{
  projectId: string
  organizationId: string
  orgSlug: string
  slug: string
  ticketIds: ReadonlyArray<string>
}>

export type TicketCheck = Readonly<{
  ticketId: string
  load: TicketLoad
  changed: boolean
  failed: boolean
  retryAt: Date | null
}>

export class GitTicketSchedule extends Context.Service<
  GitTicketSchedule,
  Readonly<{
    markDue: (
      projectId: string,
      ticketIds: ReadonlyArray<string>,
      priority: SyncPriority
    ) => Effect.Effect<void>
    due: (limit: number) => Effect.Effect<ReadonlyArray<DueTicketProject>>
    record: (
      projectId: string,
      startedAt: Date,
      checks: ReadonlyArray<TicketCheck>
    ) => Effect.Effect<void>
    postpone: (
      projectId: string,
      ticketIds: ReadonlyArray<string>,
      until: Date
    ) => Effect.Effect<void>
    forget: (
      projectId: string,
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<void>
  }>
>()("@pp/server-core/git/GitTicketSchedule") {}

const make = Effect.gen(function* () {
  const db = yield* Db

  const indexedIds = (projectId: string, ticketIds: ReadonlyArray<string>) =>
    ticketIds.length === 0
      ? Effect.succeed(new Set<string>())
      : db
          .select({ ticketId: ticketIndex.ticketId })
          .from(ticketIndex)
          .where(
            and(
              eq(ticketIndex.projectId, projectId),
              inArray(ticketIndex.ticketId, [...new Set(ticketIds)])
            )
          )
          .pipe(
            Effect.map((rows) => new Set(rows.map((row) => row.ticketId))),
            Effect.orDie
          )

  const markDue = Effect.fn("GitTicketSchedule.markDue")(function* (
    projectId: string,
    ticketIds: ReadonlyArray<string>,
    priority: SyncPriority
  ) {
    const ids = yield* indexedIds(projectId, ticketIds)
    if (ids.size === 0) return
    const now = yield* DateTime.nowAsDate
    yield* db
      .insert(githubTicketSync)
      .values(
        [...ids].map((ticketId) => ({
          projectId,
          ticketId,
          nextCheckAt: now,
          priority,
          lastActivityAt: now
        }))
      )
      .onConflictDoUpdate({
        target: [githubTicketSync.projectId, githubTicketSync.ticketId],
        set: {
          nextCheckAt: sql`least(coalesce(${githubTicketSync.nextCheckAt}, excluded.next_check_at), excluded.next_check_at)`,
          priority: sql`case when ${githubTicketSync.nextCheckAt} <= excluded.next_check_at then least(${githubTicketSync.priority}, excluded.priority) else excluded.priority end`,
          lastActivityAt: sql`excluded.last_activity_at`
        }
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Tickets could not be made due", cause)
        )
      )
  })

  const linkedProject = and(
    publishedProject(),
    exists(
      db
        .select({ id: projectIntegrationLink.id })
        .from(projectIntegrationLink)
        .where(
          and(
            eq(projectIntegrationLink.projectId, projectIndex.id),
            eq(projectIntegrationLink.provider, "github"),
            eq(projectIntegrationLink.status, "active")
          )
        )
    )
  )

  const projectFields = {
    projectId: projectIndex.id,
    organizationId: projectIndex.organizationId,
    orgSlug: organization.slug,
    slug: projectIndex.slug
  }

  const liveOrganization = and(
    eq(organization.id, projectIndex.organizationId),
    isNull(organization.deletedAt)
  )

  const due = Effect.fn("GitTicketSchedule.due")(function* (limit: number) {
    const now = yield* DateTime.nowAsDate
    const scheduled = yield* db
      .select({ ...projectFields, ticketId: githubTicketSync.ticketId })
      .from(githubTicketSync)
      .innerJoin(projectIndex, eq(projectIndex.id, githubTicketSync.projectId))
      .innerJoin(organization, liveOrganization)
      .where(and(lte(githubTicketSync.nextCheckAt, now), linkedProject))
      .orderBy(
        asc(githubTicketSync.priority),
        asc(githubTicketSync.nextCheckAt)
      )
      .limit(limit)
      .pipe(Effect.orDie)
    const unscheduled =
      scheduled.length >= limit
        ? []
        : yield* db
            .select({ ...projectFields, ticketId: ticketIndex.ticketId })
            .from(ticketIndex)
            .innerJoin(projectIndex, eq(projectIndex.id, ticketIndex.projectId))
            .innerJoin(organization, liveOrganization)
            .leftJoin(
              githubTicketSync,
              and(
                eq(githubTicketSync.projectId, ticketIndex.projectId),
                eq(githubTicketSync.ticketId, ticketIndex.ticketId)
              )
            )
            .where(
              and(
                isNull(githubTicketSync.ticketId),
                isNotNull(ticketIndex.branch),
                isNull(ticketIndex.archivedAt),
                or(
                  and(
                    isNull(ticketIndex.branchDeletedAt),
                    sql`not (coalesce(${ticketIndex.prState}, '') = 'merged' and ${ticketIndex.pr} is not null and ${ticketIndex.lastTransitionedPr} is not distinct from ${ticketIndex.pr})`
                  ),
                  sql`${ticketIndex.pr} is not null and (${ticketIndex.prState} = 'open' or (${ticketIndex.prState} = 'merged' and ${ticketIndex.lastTransitionedPr} is distinct from ${ticketIndex.pr}))`,
                  exists(
                    db
                      .select({ one: sql`1` })
                      .from(ticketBranch)
                      .where(
                        and(
                          eq(ticketBranch.projectId, ticketIndex.projectId),
                          eq(ticketBranch.ticketId, ticketIndex.ticketId),
                          sql`not (coalesce(${ticketBranch.prState}, '') = 'merged' and ${ticketBranch.landed})`
                        )
                      )
                  )
                ),
                linkedProject
              )
            )
            .limit(limit - scheduled.length)
            .pipe(Effect.orDie)
    const projects = new Map<
      string,
      Omit<DueTicketProject, "ticketIds"> & { ticketIds: Array<string> }
    >()
    for (const { ticketId, ...project } of [...scheduled, ...unscheduled]) {
      const entry = projects.get(project.projectId) ?? {
        ...project,
        ticketIds: []
      }
      entry.ticketIds.push(ticketId)
      projects.set(project.projectId, entry)
    }
    return [...projects.values()]
  })

  const record = Effect.fn("GitTicketSchedule.record")(function* (
    projectId: string,
    startedAt: Date,
    checks: ReadonlyArray<TicketCheck>
  ) {
    const ids = yield* indexedIds(
      projectId,
      checks.map((check) => check.ticketId)
    )
    const recorded = checks.filter((check) => ids.has(check.ticketId))
    if (recorded.length === 0) return
    const now = yield* DateTime.nowAsDate
    const previous = new Map(
      (yield* db
        .select()
        .from(githubTicketSync)
        .where(
          and(
            eq(githubTicketSync.projectId, projectId),
            inArray(githubTicketSync.ticketId, [...ids])
          )
        )
        .pipe(Effect.orDie)).map((row) => [row.ticketId, row])
    )
    const values = recorded.map((check) => {
      const before = previous.get(check.ticketId)
      const failures = check.failed ? (before?.failures ?? 0) + 1 : 0
      const lastActivityAt = check.changed
        ? now
        : (before?.lastActivityAt ?? null)
      return {
        projectId,
        ticketId: check.ticketId,
        nextCheckAt: nextTicketCheckAt({
          now,
          load: check.load,
          lastActivityAt,
          failures,
          retryAt: check.retryAt
        }),
        priority: ticketPriority({ now, load: check.load, lastActivityAt }),
        lastCheckedAt: now,
        lastActivityAt,
        failures
      }
    })
    const markedDuring = sql`${githubTicketSync.lastActivityAt} >= ${startedAt.toISOString()}::timestamptz`
    yield* db
      .insert(githubTicketSync)
      .values(values)
      .onConflictDoUpdate({
        target: [githubTicketSync.projectId, githubTicketSync.ticketId],
        set: {
          nextCheckAt: sql`case when ${markedDuring} then ${githubTicketSync.nextCheckAt} else excluded.next_check_at end`,
          priority: sql`case when ${markedDuring} then ${githubTicketSync.priority} else excluded.priority end`,
          lastCheckedAt: sql`excluded.last_checked_at`,
          lastActivityAt: sql`greatest(${githubTicketSync.lastActivityAt}, excluded.last_activity_at)`,
          failures: sql`excluded.failures`
        }
      })
      .pipe(Effect.orDie)
  })

  const postpone = Effect.fn("GitTicketSchedule.postpone")(function* (
    projectId: string,
    ticketIds: ReadonlyArray<string>,
    until: Date
  ) {
    const ids = yield* indexedIds(projectId, ticketIds)
    if (ids.size === 0) return
    yield* db
      .insert(githubTicketSync)
      .values(
        [...ids].map((ticketId) => ({
          projectId,
          ticketId,
          nextCheckAt: until,
          priority: SYNC_PRIORITY.branch
        }))
      )
      .onConflictDoUpdate({
        target: [githubTicketSync.projectId, githubTicketSync.ticketId],
        set: { nextCheckAt: sql`excluded.next_check_at` }
      })
      .pipe(Effect.orDie)
  })

  const forget = Effect.fn("GitTicketSchedule.forget")(function* (
    projectId: string,
    ticketIds: ReadonlyArray<string>
  ) {
    if (ticketIds.length === 0) return
    yield* db
      .delete(githubTicketSync)
      .where(
        and(
          eq(githubTicketSync.projectId, projectId),
          inArray(githubTicketSync.ticketId, [...new Set(ticketIds)])
        )
      )
      .pipe(Effect.orDie)
  })

  return GitTicketSchedule.of({ markDue, due, record, postpone, forget })
})

export const layer = Layer.effect(GitTicketSchedule, make)
