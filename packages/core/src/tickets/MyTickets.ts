import { Db } from "@pp/db"
import { ticketIndex } from "@pp/db/schema"
import {
  agentAssigneeIds,
  type MyTicketsSearchQuery,
  TicketActivityChange,
  type TicketSort,
  TicketStatus
} from "@pp/shared"
import {
  type SQL,
  and,
  arrayOverlaps,
  asc,
  count as drizzleCount,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql as drizzleSql
} from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as SqlClient from "effect/sql/SqlClient"

import {
  type ActorColumns,
  type StoredActor,
  actorOf
} from "../activity/actorRow"
import { type TicketIndexRow, baseEntryColumns } from "./indexRows"
import {
  finishedStatus,
  parentRow,
  searchCondition,
  sortValueText,
  ticketCursorCondition,
  ticketSortExpression,
  viewerToday
} from "./indexSql"
import type { TicketIndexEntry } from "./TicketIndex"
import * as TicketIndexEntries from "./TicketIndexEntries"
import type { TicketProject } from "./ticketProject"

export type OrgEntry = Readonly<{
  project: TicketProject
  entry: TicketIndexEntry
  sortValue: string
}>

export type TouchedEvent = Readonly<{
  occurredAt: Date
  actor: StoredActor
  change: TicketActivityChange
}>

export type TouchedEntry = OrgEntry &
  Readonly<{
    lastCommentAt: Date | null
    assignedEvent: TouchedEvent | null
    statusEvent: TouchedEvent | null
  }>

export type AssignedOptions = AssignedScope &
  Readonly<{
    sort?: TicketSort
    cursor?: string
    limit: number
  }>

export type AssignedScope = Readonly<{
  viewerId: string
  due?: MyTicketsSearchQuery["due"]
  doneAfter: Date | null
  q?: string
}>

export type ProjectPreview = Readonly<{
  project: TicketProject
  total: number
  entries: ReadonlyArray<TicketIndexEntry>
}>

export type TouchedOptions = Readonly<{
  viewerId: string
  gitProjectIds: ReadonlyArray<string>
  limit: number
}>

export class MyTickets extends Context.Service<
  MyTickets,
  Readonly<{
    assignedTo: (
      projects: ReadonlyArray<TicketProject>,
      options: AssignedOptions
    ) => Effect.Effect<ReadonlyArray<OrgEntry>>
    countAssignedByStatus: (
      projects: ReadonlyArray<TicketProject>,
      scope: AssignedScope
    ) => Effect.Effect<
      ReadonlyArray<
        Readonly<{
          project: TicketProject
          status: TicketStatus
          count: number
        }>
      >
    >
    assignedPerProject: (
      projects: ReadonlyArray<TicketProject>,
      scope: AssignedScope & Readonly<{ perProject: number }>
    ) => Effect.Effect<ReadonlyArray<ProjectPreview>>
    touchedBy: (
      projects: ReadonlyArray<TicketProject>,
      options: TouchedOptions
    ) => Effect.Effect<ReadonlyArray<TouchedEntry>>
  }>
>()("@pp/core/tickets/MyTickets") {}

const viewerAssignees = (viewerId: string) => [
  viewerId,
  ...agentAssigneeIds(viewerId)
]

const decodeActivityChange = Schema.decodeUnknownSync(TicketActivityChange)

const touchedEventOf = (
  row:
    | (ActorColumns & Readonly<{ occurredAt: Date | null; change: unknown }>)
    | null
) =>
  row === null || row.occurredAt === null
    ? null
    : {
        occurredAt: row.occurredAt,
        actor: actorOf(row),
        change: decodeActivityChange(row.change)
      }

const DUE_SOON_DAYS = 7

const UPDATED_DESC: TicketSort = { key: "updated", dir: "desc" }

const acrossProjects = (
  projects: ReadonlyArray<TicketProject>,
  conditions: ReadonlyArray<SQL | undefined>
) =>
  and(
    inArray(
      ticketIndex.projectId,
      projects.map((p) => p.projectId)
    ),
    isNull(ticketIndex.archivedAt),
    ...conditions
  )

const orgEntriesOf = <Row extends TicketIndexRow>(
  projects: ReadonlyArray<TicketProject>,
  rows: ReadonlyArray<Row>,
  entries: ReadonlyArray<TicketIndexEntry>
) => {
  const byId = new Map(projects.map((p) => [p.projectId, p]))
  return rows.flatMap((row, index) => {
    const project = byId.get(row.projectId)
    if (!project) return []
    return [
      {
        project,
        entry: entries[index],
        sortValue: row.updatedAt.toISOString(),
        row
      }
    ]
  })
}

const finishedTicket = finishedStatus(parentRow)

const dueSoon = (viewerId: string) =>
  drizzleSql`(${ticketIndex.due} <= ${viewerToday(viewerId)} + ${DUE_SOON_DAYS}::int and not ${finishedTicket})`

const assignedConditions = (scope: AssignedScope) => [
  arrayOverlaps(ticketIndex.assignees, viewerAssignees(scope.viewerId)),
  scope.doneAfter === null
    ? drizzleSql`not ${finishedTicket}`
    : or(
        drizzleSql`not ${finishedTicket}`,
        gt(ticketIndex.updatedAt, scope.doneAfter)
      ),
  scope.due === undefined
    ? undefined
    : scope.due === "soon"
      ? dueSoon(scope.viewerId)
      : drizzleSql`${dueSoon(scope.viewerId)} is not true`,
  searchCondition(scope.q)
]

type TouchedProjectionRow = TicketIndexRow &
  Readonly<{
    lastCommentAt: Date | null
    aOccurredAt: Date | null
    aActorKind: ActorColumns["actorKind"] | null
    aActorUserId: ActorColumns["actorUserId"]
    aActorClientId: ActorColumns["actorClientId"]
    aActorClientName: ActorColumns["actorClientName"]
    aActorSource: ActorColumns["actorSource"]
    aImportedName: ActorColumns["importedName"]
    aImportedSource: ActorColumns["importedSource"]
    aImportedId: ActorColumns["importedId"]
    aChange: unknown
    sOccurredAt: Date | null
    sActorKind: ActorColumns["actorKind"] | null
    sActorUserId: ActorColumns["actorUserId"]
    sActorClientId: ActorColumns["actorClientId"]
    sActorClientName: ActorColumns["actorClientName"]
    sActorSource: ActorColumns["actorSource"]
    sImportedName: ActorColumns["importedName"]
    sImportedSource: ActorColumns["importedSource"]
    sImportedId: ActorColumns["importedId"]
    sChange: unknown
  }>

const make = Effect.gen(function* () {
  const db = yield* Db
  const sql = yield* SqlClient.SqlClient
  const { hydrate } = yield* TicketIndexEntries.TicketIndexEntries

  const queryAcross = Effect.fnUntraced(function* (
    projects: ReadonlyArray<TicketProject>,
    conditions: ReadonlyArray<SQL | undefined>,
    sort: TicketSort,
    limit: number
  ) {
    if (projects.length === 0) return []
    const expression = ticketSortExpression(sort)
    const inDirection = sort.dir === "asc" ? asc : desc
    const rows = yield* db
      .select({ ...baseEntryColumns, sortValue: expression })
      .from(ticketIndex)
      .where(acrossProjects(projects, conditions))
      .orderBy(inDirection(expression), inDirection(ticketIndex.ticketId))
      .limit(Math.max(1, limit))
      .pipe(Effect.orDie)
    const entries = yield* hydrate(rows)
    return orgEntriesOf(projects, rows, entries).map(({ row, ...entry }) => ({
      ...entry,
      sortValue: sortValueText(row.sortValue)
    }))
  })

  const countAssignedByStatus = Effect.fn("MyTickets.countAssignedByStatus")(
    function* (projects: ReadonlyArray<TicketProject>, scope: AssignedScope) {
      if (projects.length === 0) return []
      const byId = new Map(projects.map((p) => [p.projectId, p]))
      return yield* db
        .select({
          projectId: ticketIndex.projectId,
          status: ticketIndex.status,
          count: drizzleCount()
        })
        .from(ticketIndex)
        .where(acrossProjects(projects, assignedConditions(scope)))
        .groupBy(ticketIndex.projectId, ticketIndex.status)
        .pipe(
          Effect.map((rows) =>
            rows.flatMap((row) => {
              const project = byId.get(row.projectId)
              if (!project) return []
              return [
                {
                  project,
                  status: TicketStatus.make(row.status),
                  count: row.count
                }
              ]
            })
          ),
          Effect.orDie
        )
    }
  )

  const assignedPerProject = Effect.fn("MyTickets.assignedPerProject")(
    function* (
      projects: ReadonlyArray<TicketProject>,
      scope: AssignedScope & Readonly<{ perProject: number }>
    ) {
      if (projects.length === 0) return []
      const ranked = db
        .select({
          projectId: ticketIndex.projectId,
          ticketId: ticketIndex.ticketId,
          position: drizzleSql<number>`row_number() over (
          partition by ${ticketIndex.projectId}
          order by ${ticketIndex.updatedAt} desc, ${ticketIndex.ticketId} desc
        )`
            .mapWith(Number)
            .as("position"),
          total: drizzleSql<number>`count(*) over (
          partition by ${ticketIndex.projectId}
        )`
            .mapWith(Number)
            .as("total")
        })
        .from(ticketIndex)
        .where(acrossProjects(projects, assignedConditions(scope)))
        .as("ranked")
      const rows = yield* db
        .select({ ...baseEntryColumns, total: ranked.total })
        .from(ticketIndex)
        .innerJoin(
          ranked,
          and(
            eq(ranked.projectId, ticketIndex.projectId),
            eq(ranked.ticketId, ticketIndex.ticketId)
          )
        )
        .where(lte(ranked.position, Math.max(1, scope.perProject)))
        .orderBy(asc(ranked.projectId), asc(ranked.position))
        .pipe(Effect.orDie)
      const hydrated = yield* hydrate(rows)
      const projectsById = new Map(projects.map((p) => [p.projectId, p]))
      const byProject = new Map<
        string,
        {
          project: TicketProject
          total: number
          entries: Array<TicketIndexEntry>
        }
      >()
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        const project = projectsById.get(row.projectId)
        if (!project) continue
        const entry = hydrated[i]
        const current = byProject.get(row.projectId)
        if (current === undefined)
          byProject.set(row.projectId, {
            project,
            total: row.total,
            entries: [entry]
          })
        else current.entries.push(entry)
      }
      return [...byProject.values()]
    }
  )

  const assignedTo = Effect.fn("MyTickets.assignedTo")(function* (
    projects: ReadonlyArray<TicketProject>,
    options: AssignedOptions
  ) {
    const sort = options.sort ?? UPDATED_DESC
    return yield* queryAcross(
      projects,
      [
        ...assignedConditions(options),
        ticketCursorCondition(
          { sort, cursor: options.cursor },
          ticketSortExpression(sort)
        )
      ],
      sort,
      options.limit
    )
  })

  const touchedSelectColumns = sql.literal(`
    ${Object.entries(baseEntryColumns)
      .map(
        ([key, column]) =>
          `t.${column.name}${column.getSQLType() === "date" ? "::text" : ""} as "${key}"`
      )
      .join(",\n    ")},
    tt.last_comment_at as "lastCommentAt",
    a.occurred_at as "aOccurredAt",
    a.actor_kind as "aActorKind",
    a.actor_user_id as "aActorUserId",
    a.actor_client_id as "aActorClientId",
    a.actor_client_name as "aActorClientName",
    a.actor_source as "aActorSource",
    a.imported_name as "aImportedName",
    a.imported_source as "aImportedSource",
    a.imported_id as "aImportedId",
    a.change as "aChange",
    s.occurred_at as "sOccurredAt",
    s.actor_kind as "sActorKind",
    s.actor_user_id as "sActorUserId",
    s.actor_client_id as "sActorClientId",
    s.actor_client_name as "sActorClientName",
    s.actor_source as "sActorSource",
    s.imported_name as "sImportedName",
    s.imported_source as "sImportedSource",
    s.imported_id as "sImportedId",
    s.change as "sChange"
  `)

  const touchedBy = Effect.fn("MyTickets.touchedBy")(function* (
    projects: ReadonlyArray<TicketProject>,
    options: TouchedOptions
  ) {
    if (projects.length === 0) return []
    const limit = Math.max(1, options.limit)
    const gitSet = new Set(options.gitProjectIds)
    const gitIds: Array<string> = []
    const nonGitIds: Array<string> = []
    for (const p of projects) {
      if (gitSet.has(p.projectId)) gitIds.push(p.projectId)
      else nonGitIds.push(p.projectId)
    }
    const rows =
      nonGitIds.length === 0
        ? yield* sql<TouchedProjectionRow>`
            with top_touched as (
              select
                u.project_id,
                u.ticket_id,
                u.last_comment_at,
                u.assigned_event_id,
                u.status_event_id as eff_status_event_id,
                u.activity_at as eff_activity_at,
                u.ticket_updated_at
              from ticket_user_activity u
              where u.user_id = ${options.viewerId}
                and u.project_id = any(${gitIds}::uuid[])
                and u.archived = false
              order by u.activity_at desc nulls last, u.ticket_updated_at desc, u.ticket_id desc
              limit ${limit}
            )
            select ${touchedSelectColumns}
            from top_touched tt
            join ticket_index t
              on t.project_id = tt.project_id
              and t.ticket_id = tt.ticket_id
            left join ticket_activity a on a.id = tt.assigned_event_id
            left join ticket_activity s on s.id = tt.eff_status_event_id
            order by tt.eff_activity_at desc nulls last, t.updated_at desc, t.ticket_id desc
          `
        : gitIds.length === 0
          ? yield* sql<TouchedProjectionRow>`
              with top_touched as (
                select
                  u.project_id,
                  u.ticket_id,
                  u.last_comment_at,
                  u.assigned_event_id,
                  u.non_git_status_event_id as eff_status_event_id,
                  u.non_git_activity_at as eff_activity_at,
                  u.ticket_updated_at
                from ticket_user_activity u
                where u.user_id = ${options.viewerId}
                  and u.project_id = any(${nonGitIds}::uuid[])
                  and u.archived = false
                order by u.non_git_activity_at desc nulls last, u.ticket_updated_at desc, u.ticket_id desc
                limit ${limit}
              )
              select ${touchedSelectColumns}
              from top_touched tt
              join ticket_index t
                on t.project_id = tt.project_id
                and t.ticket_id = tt.ticket_id
              left join ticket_activity a on a.id = tt.assigned_event_id
              left join ticket_activity s on s.id = tt.eff_status_event_id
              order by tt.eff_activity_at desc nulls last, t.updated_at desc, t.ticket_id desc
            `
          : yield* sql<TouchedProjectionRow>`
              with candidates as (
                (
                  select
                    u.project_id,
                    u.ticket_id,
                    u.last_comment_at,
                    u.assigned_event_id,
                    u.status_event_id as eff_status_event_id,
                    u.activity_at as eff_activity_at,
                    u.ticket_updated_at
                  from ticket_user_activity u
                  where u.user_id = ${options.viewerId}
                    and u.project_id = any(${gitIds}::uuid[])
                    and u.archived = false
                  order by u.activity_at desc nulls last, u.ticket_updated_at desc, u.ticket_id desc
                  limit ${limit}
                )
                union all
                (
                  select
                    u.project_id,
                    u.ticket_id,
                    u.last_comment_at,
                    u.assigned_event_id,
                    u.non_git_status_event_id as eff_status_event_id,
                    u.non_git_activity_at as eff_activity_at,
                    u.ticket_updated_at
                  from ticket_user_activity u
                  where u.user_id = ${options.viewerId}
                    and u.project_id = any(${nonGitIds}::uuid[])
                    and u.archived = false
                  order by u.non_git_activity_at desc nulls last, u.ticket_updated_at desc, u.ticket_id desc
                  limit ${limit}
                )
              ),
              top_touched as (
                select *
                from candidates
                order by eff_activity_at desc nulls last, ticket_updated_at desc, ticket_id desc
                limit ${limit}
              )
              select ${touchedSelectColumns}
              from top_touched tt
              join ticket_index t
                on t.project_id = tt.project_id
                and t.ticket_id = tt.ticket_id
              left join ticket_activity a on a.id = tt.assigned_event_id
              left join ticket_activity s on s.id = tt.eff_status_event_id
              order by tt.eff_activity_at desc nulls last, t.updated_at desc, t.ticket_id desc
            `
    const hydrated = yield* hydrate(rows)
    return orgEntriesOf(projects, rows, hydrated).map(({ row, ...entry }) => ({
      ...entry,
      lastCommentAt: row.lastCommentAt,
      assignedEvent:
        row.aOccurredAt === null || row.aActorKind === null
          ? null
          : touchedEventOf({
              occurredAt: row.aOccurredAt,
              actorKind: row.aActorKind,
              actorUserId: row.aActorUserId,
              actorClientId: row.aActorClientId,
              actorClientName: row.aActorClientName,
              actorSource: row.aActorSource,
              importedName: row.aImportedName,
              importedSource: row.aImportedSource,
              importedId: row.aImportedId,
              change: row.aChange
            }),
      statusEvent:
        row.sOccurredAt === null || row.sActorKind === null
          ? null
          : touchedEventOf({
              occurredAt: row.sOccurredAt,
              actorKind: row.sActorKind,
              actorUserId: row.sActorUserId,
              actorClientId: row.sActorClientId,
              actorClientName: row.sActorClientName,
              actorSource: row.sActorSource,
              importedName: row.sImportedName,
              importedSource: row.sImportedSource,
              importedId: row.sImportedId,
              change: row.sChange
            })
    }))
  }, Effect.orDie)

  return MyTickets.of({
    assignedTo,
    countAssignedByStatus,
    assignedPerProject,
    touchedBy
  })
})

export const layer = Layer.effect(MyTickets, make)
