import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  organization,
  projectIndex,
  projectKey,
  projectStatus,
  ticketBranch,
  ticketIndex,
  ticketRelationIndex,
  userSettings
} from "@pp/db/schema"
import {
  type ChecksStatus,
  type PullRequestState,
  type TicketFlag,
  type TicketPriority,
  type TicketParent,
  TypeKey,
  LEGACY_NO_TYPE,
  NO_TYPE_FILTER,
  ESTIMATE_SIZES,
  EPIC_SECTION_NONE,
  type DueDate,
  Estimate,
  GroupId,
  estimateRank,
  formatMovedFrom,
  parseTicketMentionId,
  NotFound,
  TagName,
  TicketActivityChange,
  TicketId,
  TicketLinks,
  TicketRank,
  tryDecodeCursor,
  type DueFilterValue,
  type EstimateFilterValue,
  noDueSortValue,
  type TicketCountQuery,
  type TicketFilter,
  type TicketListQuery,
  type TicketSequenceEntry,
  type TicketPageQuery,
  type TicketSection,
  type MyTicketsSearchQuery,
  type TicketSort,
  type TicketRelations,
  type TicketTitle,
  type ParentFilter,
  type TypeFilter,
  TicketStatus,
  EPIC_TYPE,
  agentAssigneeIds,
  foldForSearch,
  type ProjectKeys
} from "@pp/shared"
import {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  count as drizzleCount,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql as drizzleSql,
  type SQL
} from "drizzle-orm"
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as SqlClient from "effect/sql/SqlClient"

import {
  actorOf,
  type ActorColumns,
  type StoredActor
} from "../activity/actorRow"
import type * as TicketDocs from "./TicketDocs"
import * as TicketIndexRepairs from "./TicketIndexRepairs"
import type { TicketProject } from "./ticketProject"
import {
  relationsFromRows,
  type RelationEdge,
  type RelationRow
} from "./ticketRelations"

export type TicketIndexMembers = Readonly<{
  sprints: ReadonlyArray<string>
  tickets: ReadonlyArray<string>
  outsideSprints: ReadonlyArray<string> | null
}>

export type TicketIndexSprintTicket = Readonly<{
  id: TicketId
  sprintId: GroupId
  status: TicketStatus
  estimate: Estimate | null
  archived: boolean
}>

export interface TicketIndexQueryOptions {
  readonly viewerId: string
  readonly ticketIds?: ReadonlyArray<string>
  readonly members?: TicketIndexMembers
  readonly excludeTicketIds?: ReadonlyArray<string>
  readonly sectionMembers?: TicketIndexMembers
  readonly attachableTo?: TicketIndexAttachable
  readonly limit: number
}

export type TicketIndexAttachable = Readonly<{
  parent: string
  leavesOnly: boolean
}>

export interface TicketIndexCountOptions {
  readonly viewerId: string
  readonly ticketIds?: ReadonlyArray<string>
  readonly members?: TicketIndexMembers
  readonly excludeTicketIds?: ReadonlyArray<string>
}

export interface TicketIndexCounts {
  readonly total: number
  readonly byStatus: Readonly<Record<string, number>>
}

export type TicketIndexEntry = Readonly<{
  id: TicketId
  title: string
  status: TicketStatus
  type: TypeKey | null
  priority: TicketPriority
  rank: TicketRank
  estimate: Estimate | null
  due: DueDate | null
  tags: ReadonlyArray<TagName>
  repoId: string | null
  branch: string | null
  pr: number | null
  prState: PullRequestState | null
  prDraft: boolean
  prBase: string | null
  ignoredBranches: ReadonlyArray<string>
  lastTransitionedPr: number | null
  branchDeletedAt: Date | null
  checks: ChecksStatus | null
  checksHeadSha: string | null
  checksUpdatedAt: Date | null
  assignees: ReadonlyArray<string>
  parent: TicketParent | null
  subTicketCount: number
  subTicketDoneCount: number
  subTicketsInSection?: number
  openBlockerCount: number
  openBlockingCount: number
  relatedCount: number
  duplicateCount: number
  links: TicketLinks
  flag: TicketFlag | null
  archivedAt: Date | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}>

export type TicketGitEntry = Omit<
  TicketIndexEntry,
  | "parent"
  | "subTicketCount"
  | "subTicketDoneCount"
  | "subTicketsInSection"
  | "openBlockerCount"
  | "openBlockingCount"
  | "relatedCount"
  | "duplicateCount"
  | "links"
>

export type TicketRankGap = Readonly<{
  lower: TicketRank | null
  upper: TicketRank | null
}>

/** A section with `members` holds exactly those tickets; one without catches the rest. */
export type TicketIndexSection = Readonly<{
  key: string
  members?: TicketIndexMembers
}>

export type TicketIndexSectionsOptions = TicketIndexCountOptions &
  Readonly<{
    limit: number
    sections:
      | "status"
      | "parent"
      | "ticketParent"
      | ReadonlyArray<TicketIndexSection>
  }>

export type TicketIndexSections = ReadonlyMap<
  string,
  Readonly<{
    counts: TicketIndexCounts
    entries: ReadonlyArray<TicketIndexQueryEntry>
  }>
>

export type TicketIndexSectionOrder = Data.TaggedEnum<{
  status: {}
  parent: Readonly<{ keys: ReadonlyArray<string> }>
  ticketParent: Readonly<{ keys: ReadonlyArray<string> }>
  explicit: Readonly<{ sections: ReadonlyArray<TicketIndexSection> }>
}>
export const TicketIndexSectionOrder =
  Data.taggedEnum<TicketIndexSectionOrder>()

export type TicketIndexWithinOrder = Readonly<{
  sort: TicketSort
  nestAcrossSections?: boolean
}>

export type TicketIndexSequenceOptions = TicketIndexCountOptions &
  Readonly<{
    sections: TicketIndexSectionOrder
    within: TicketIndexWithinOrder
  }>

export type TicketIndexQueryEntry = Readonly<{
  entry: TicketIndexEntry
  sortValue: string
  orderKey: string
}>

export type TicketIndexOrgEntry = Readonly<{
  project: TicketProject
  entry: TicketIndexEntry
  sortValue: string
}>

export type TicketIndexTouchedEvent = Readonly<{
  occurredAt: Date
  actor: StoredActor
  change: TicketActivityChange
}>

export type TicketIndexTouchedEntry = TicketIndexOrgEntry &
  Readonly<{
    lastCommentAt: Date | null
    assignedEvent: TicketIndexTouchedEvent | null
    statusEvent: TicketIndexTouchedEvent | null
  }>

export type TicketIndexAssignedOptions = TicketIndexAssignedScope &
  Readonly<{
    sort?: TicketSort
    cursor?: string
    limit: number
  }>

export type TicketIndexAssignedScope = Readonly<{
  viewerId: string
  due?: MyTicketsSearchQuery["due"]
  doneAfter: Date | null
  q?: string
}>

export type TicketIndexProjectPreview = Readonly<{
  project: TicketProject
  total: number
  entries: ReadonlyArray<TicketIndexEntry>
}>

export type TicketIndexTouchedOptions = Readonly<{
  viewerId: string
  gitProjectIds: ReadonlyArray<string>
  limit: number
}>

export type MovedTicketRow = Readonly<{
  projectSlug: string
  ticketId: string
}>

export type TicketIndexMatch = TicketProject &
  Readonly<{
    ticketId: string
    branch: string
  }>

export interface TicketIndexRebuildProjectSummary {
  readonly project: TicketProject
  readonly indexed: number
  readonly skipped: number
}

export interface TicketIndexRebuildSummary {
  readonly projects: ReadonlyArray<TicketIndexRebuildProjectSummary>
}

export interface TicketIndexDrift {
  readonly missing: ReadonlyArray<string>
  readonly orphaned: ReadonlyArray<string>
  readonly stale: ReadonlyArray<string>
}

export interface TicketIndexReconcileProjectSummary {
  readonly project: TicketProject
  readonly drift: TicketIndexDrift
  readonly rebuilt: boolean
  readonly indexed: number
  readonly skipped: number
}

export interface TicketIndexReconcileSummary {
  readonly projects: ReadonlyArray<TicketIndexReconcileProjectSummary>
  readonly reconciled: number
}

export interface TicketIndexReconcileOptions {
  readonly force?: boolean
}

export type TicketDetailMeta = Readonly<{
  id: TicketId
  title: string
  status: TicketStatus
  type: TypeKey | null
  branchDeletedAt: Date | null
  subTicketCount: number
  subTicketDoneCount: number
}>

export class TicketIndex extends Context.Service<
  TicketIndex,
  Readonly<{
    projectFor: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<TicketProject, NotFound>
    projectsFor: (
      orgSlug: string,
      slugs: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<TicketProject>>
    assignedTo: (
      projects: ReadonlyArray<TicketProject>,
      options: TicketIndexAssignedOptions
    ) => Effect.Effect<ReadonlyArray<TicketIndexOrgEntry>>
    countAssignedByStatus: (
      projects: ReadonlyArray<TicketProject>,
      scope: TicketIndexAssignedScope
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
      scope: TicketIndexAssignedScope & Readonly<{ perProject: number }>
    ) => Effect.Effect<ReadonlyArray<TicketIndexProjectPreview>>
    touchedBy: (
      projects: ReadonlyArray<TicketProject>,
      options: TicketIndexTouchedOptions
    ) => Effect.Effect<ReadonlyArray<TicketIndexTouchedEntry>>
    list: (
      project: TicketProject,
      ticketIds?: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<TicketIndexEntry>>
    detailMeta: (
      project: TicketProject,
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyMap<string, TicketDetailMeta>>
    gitEntries: (
      project: TicketProject
    ) => Effect.Effect<ReadonlyArray<TicketGitEntry>>
    titles: (
      project: TicketProject
    ) => Effect.Effect<ReadonlyArray<TicketTitle>>
    archivedIds: (
      project: TicketProject
    ) => Effect.Effect<ReadonlyArray<string>>
    query: (
      project: TicketProject,
      query: TicketPageQuery,
      options: TicketIndexQueryOptions
    ) => Effect.Effect<ReadonlyArray<TicketIndexQueryEntry>>
    querySections: (
      project: TicketProject,
      query: TicketListQuery,
      options: TicketIndexSectionsOptions
    ) => Effect.Effect<TicketIndexSections>
    sequence: (
      project: TicketProject,
      query: TicketListQuery,
      options: TicketIndexSequenceOptions
    ) => Effect.Effect<ReadonlyArray<TicketSequenceEntry>>
    orderKeyFor: (
      project: TicketProject,
      ticketId: string,
      sort: TicketSort
    ) => Effect.Effect<string | null>
    topRank: (project: TicketProject) => Effect.Effect<TicketRank | null>
    rankGap: (
      project: TicketProject,
      anchorId: string,
      side: "after" | "before",
      excludeId: string
    ) => Effect.Effect<TicketRankGap | null>
    count: (
      project: TicketProject,
      query: TicketCountQuery,
      options: TicketIndexCountOptions
    ) => Effect.Effect<TicketIndexCounts>
    listIds: (project: TicketProject) => Effect.Effect<ReadonlyArray<string>>
    sprintTickets: (
      project: TicketProject,
      sprintIds?: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<TicketIndexSprintTicket>>
    existingIds: (
      project: TicketProject,
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlySet<string>>
    mentionableIds: (
      project: TicketProject,
      mentionIds: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlySet<string>>
    movedTo: (
      project: TicketProject,
      ticketId: string
    ) => Effect.Effect<MovedTicketRow | null>
    reserveTicketNumber: (project: TicketProject) => Effect.Effect<number>
    projectKeys: (project: TicketProject) => Effect.Effect<ProjectKeys>
    syncFormerKeys: (
      project: TicketProject,
      formerKeys: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<string>>
    tagUsageCounts: (
      project: TicketProject
    ) => Effect.Effect<Readonly<Record<string, number>>>
    findTicketIdsByTag: (
      project: TicketProject,
      tag: string
    ) => Effect.Effect<ReadonlyArray<string>>
    findTicketIdsByStatus: (
      project: TicketProject,
      status: string
    ) => Effect.Effect<ReadonlyArray<string>>
    upsertTicket: (
      project: TicketProject,
      document: TicketDocs.TicketDocument
    ) => Effect.Effect<void>
    deleteTicket: (
      project: TicketProject,
      ticketId: string
    ) => Effect.Effect<void>
    relationsOf: (
      project: TicketProject,
      ticketId: string
    ) => Effect.Effect<TicketRelations>
    relationsOfMany: (
      project: TicketProject,
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyMap<string, TicketRelations>>
    relationEdges: (
      project: TicketProject
    ) => Effect.Effect<ReadonlyArray<RelationEdge>>
  }>
>()("@pp/server-core/tickets/TicketIndex") {}

const viewerAssignees = (viewerId: string) => [
  viewerId,
  ...agentAssigneeIds(viewerId)
]

const makeTicketId = Schema.decodeUnknownSync(TicketId)
const makeGroupId = Schema.decodeUnknownSync(GroupId)
const makeTagName = Schema.decodeUnknownSync(TagName)
const decodeEstimate = Schema.decodeUnknownOption(Estimate)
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

const estimateFromIndex = (
  unit: (typeof ticketIndex.$inferSelect)["estimateUnit"],
  value: number | null
) => {
  if (unit === null || value === null) return null
  const candidate = Match.value(unit).pipe(
    Match.when("time", (unit) => ({ unit, minutes: value })),
    Match.when("tshirt", (unit) => ({
      unit,
      value: ESTIMATE_SIZES[value - 1]
    })),
    Match.orElse((unit) => ({ unit, value }))
  )
  return Option.getOrNull(decodeEstimate(candidate))
}

export const ticketIndexRowFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) => ({
  organizationId: project.organizationId,
  projectId: project.projectId,
  ticketId: document.id,
  title: document.title,
  status: document.status,
  type: document.type,
  priority: document.priority,
  rank: document.rank,
  estimateUnit: document.estimate?.unit ?? null,
  estimateValue: document.estimate ? estimateRank(document.estimate) : null,
  due: document.due ?? null,
  tags: [...document.tags],
  assignees: [...document.assignees],
  parent: document.parent ?? null,
  sprintId: document.sprint ?? null,
  repoId: document.branch === null ? null : (document.repo ?? null),
  movedFrom: [...(document.movedFrom ?? [])],
  branch: document.branch,
  pr: document.pr,
  prState: document.prState,
  prDraft: document.prDraft ?? false,
  prBase: document.prBase ?? null,
  lastTransitionedPr: document.lastTransitionedPr,
  ignoredBranches: [...(document.ignoredBranches ?? [])],
  archivedAt: document.archivedAt,
  flagReason: document.flag?.reason ?? null,
  flaggedBy: document.flag?.by ?? null,
  flaggedAt: document.flag?.at ?? null,
  createdBy: document.createdBy,
  createdAt: document.createdAt,
  updatedAt: document.updatedAt
})

const flagFromIndex = (
  row: Pick<
    typeof ticketIndex.$inferSelect,
    "flagReason" | "flaggedBy" | "flaggedAt"
  >
) => {
  if (row.flaggedBy === null || row.flaggedAt === null) return null
  return row.flagReason === null
    ? { by: row.flaggedBy, at: row.flaggedAt }
    : { reason: row.flagReason, by: row.flaggedBy, at: row.flaggedAt }
}

export const ticketBranchRowsFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) =>
  (document.stack ?? []).map((layer, position) => ({
    projectId: project.projectId,
    ticketId: document.id,
    branch: layer.branch,
    position,
    base: layer.base ?? null,
    pr: layer.pr ?? null,
    prState: layer.prState ?? null,
    prDraft: layer.prDraft ?? false,
    landed: layer.landed ?? false
  }))

export const ticketRelationRowsFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) => {
  const edges = [
    ...(document.blockedBy ?? []).map((to) => ({
      to,
      kind: "blocked_by" as const
    })),
    ...(document.relatedTo ?? []).map((to) => ({
      to,
      kind: "related" as const
    })),
    ...(document.duplicateOf === undefined
      ? []
      : [{ to: document.duplicateOf, kind: "duplicate_of" as const }])
  ]
  const seen = new Set<string>()
  return edges.flatMap(({ to, kind }) => {
    const key = `${kind}:${to}`
    if (to === document.id || seen.has(key)) return []
    seen.add(key)
    return [
      {
        projectId: project.projectId,
        fromTicketId: document.id,
        toTicketId: to,
        kind
      }
    ]
  })
}

const ticketIdSortExpression = drizzleSql<string>`case
  when ${ticketIndex.ticketId} ~ '-[0-9]+$' then
    case
      when length(substring(${ticketIndex.ticketId} from '[0-9]+$')) < 10
        then lpad(substring(${ticketIndex.ticketId} from '[0-9]+$'), 10, '0')
      else substring(${ticketIndex.ticketId} from '[0-9]+$')
    end
  else ${ticketIndex.ticketId}
end`

const ticketPrioritySortExpression = drizzleSql<string>`case ${ticketIndex.priority}
  when 'high' then '03'
  when 'med' then '02'
  else '01'
end`

const projectEstimationExpression = drizzleSql`(select ${projectIndex.estimation} from ${projectIndex} where ${projectIndex.id} = ${ticketIndex.projectId})`

const activeEstimateCondition = drizzleSql`${ticketIndex.estimateUnit} = ${projectEstimationExpression}`

const ticketEstimateSortExpression = drizzleSql<string>`case
  when ${activeEstimateCondition} then lpad(${ticketIndex.estimateValue}::text, 6, '0')
  else '000000'
end`

const activeEstimateSizeCondition = (rank: number) =>
  drizzleSql`(${activeEstimateCondition} and ${ticketIndex.estimateUnit} = 'tshirt' and ${ticketIndex.estimateValue} = ${rank})`

const estimateFilterCondition = (value: EstimateFilterValue) => {
  switch (value) {
    case "none":
      return drizzleSql`${ticketIndex.estimateUnit} is distinct from ${projectEstimationExpression}`
    case "any":
      return activeEstimateCondition
    case "stale":
      return drizzleSql`(${ticketIndex.estimateUnit} is not null and ${ticketIndex.estimateUnit} is distinct from ${projectEstimationExpression})`
    default:
      return activeEstimateSizeCondition(ESTIMATE_SIZES.indexOf(value) + 1)
  }
}

const DUE_SOON_DAYS = 7

const viewerToday = (viewerId: string) =>
  drizzleSql`(now() at time zone coalesce((select ${userSettings.timeZone} from ${userSettings} where ${userSettings.userId} = ${viewerId}), 'UTC'))::date`

const dueInWeek = (viewerId: string, weeksLater: number) => {
  const monday = drizzleSql`date_trunc('week', ${viewerToday(viewerId)}::timestamp)::date`
  return drizzleSql`(${ticketIndex.due} >= ${monday} + ${7 * weeksLater}::int and ${ticketIndex.due} < ${monday} + ${7 * (weeksLater + 1)}::int)`
}

const dueFilterCondition = (value: DueFilterValue, viewerId: string) => {
  switch (value) {
    case "overdue":
      return drizzleSql`(${ticketIndex.due} < ${viewerToday(viewerId)} and ${ticketIndex.archivedAt} is null and not ${finishedStatus(parentRow)})`
    case "this_week":
      return dueInWeek(viewerId, 0)
    case "next_week":
      return dueInWeek(viewerId, 1)
    case "any":
      return isNotNull(ticketIndex.due)
    case "none":
      return isNull(ticketIndex.due)
  }
}

export const ticketSortExpression = (sort: TicketSort) => {
  switch (sort.key) {
    case "manual":
      return drizzleSql<string>`${ticketIndex.rank} collate "C"`
    case "id":
      return ticketIdSortExpression
    case "created":
      return drizzleSql<Date>`${ticketIndex.createdAt}`
    case "updated":
      return drizzleSql<Date>`${ticketIndex.updatedAt}`
    case "title":
      return drizzleSql<string>`lower(${ticketIndex.title}) collate "C"`
    case "priority":
      return ticketPrioritySortExpression
    case "estimate":
      return ticketEstimateSortExpression
    case "due":
      return drizzleSql<string>`coalesce(to_char(${ticketIndex.due}, 'YYYY-MM-DD'), ${noDueSortValue(sort.dir)}::text) collate "C"`
  }
  throw new Error("unsupported ticket sort key")
}

export const TICKET_ORDER_KEY_SEPARATOR = "\u0000"

const sortValueText = (sortValue: string | Date) =>
  sortValue instanceof Date ? sortValue.toISOString() : sortValue

const toOrderKey = (sortValue: string, ticketId: string) =>
  `${sortValue}${TICKET_ORDER_KEY_SEPARATOR}${ticketId}`

const cursorSortValue = (sort: TicketSort, value: string) => {
  if (sort.key !== "created" && sort.key !== "updated") return value
  const date = DateTime.make(value)
  return Option.isSome(date) ? DateTime.toDate(date.value) : undefined
}

export const ticketCursorCondition = (
  query: TicketListQuery,
  expression: SQL<string | Date>
) => {
  const cursor = tryDecodeCursor(query.cursor)
  if (!cursor) return undefined
  const value = cursorSortValue(query.sort, cursor.sort)
  if (value === undefined) return undefined
  const ascending = query.sort.dir === "asc"
  const afterPrimary = ascending
    ? drizzleSql`${expression} > ${value}`
    : drizzleSql`${expression} < ${value}`
  return or(
    afterPrimary,
    and(
      drizzleSql`${expression} = ${value}`,
      ascending
        ? gt(ticketIndex.ticketId, cursor.id)
        : lt(ticketIndex.ticketId, cursor.id)
    )
  )
}

const UPDATED_DESC: TicketSort = { key: "updated", dir: "desc" }

const columnOf = (table: SQL, column: AnyPgColumn) =>
  drizzleSql`${table}.${drizzleSql.identifier(column.name)}`

const parentRow = drizzleSql`${ticketIndex}`
const childRow = drizzleSql`${drizzleSql.identifier("child_tickets")}`

const isChildRow = drizzleSql`${columnOf(childRow, ticketIndex.projectId)} = ${columnOf(parentRow, ticketIndex.projectId)}
  and ${columnOf(childRow, ticketIndex.parent)} = ${columnOf(parentRow, ticketIndex.ticketId)}`

const finishedStatus = (
  row: SQL
) => drizzleSql`(${columnOf(row, ticketIndex.status)} = 'done' or exists (
  select 1 from ${projectStatus} s
  where s.project_id = ${columnOf(row, ticketIndex.projectId)}
    and s.slug = ${columnOf(row, ticketIndex.status)}
    and s.phase = 'finished'
))`

const parentTicketRow = drizzleSql`${drizzleSql.identifier("parent_ticket")}`

const epicSection = drizzleSql`coalesce((
  select case when ${columnOf(parentTicketRow, ticketIndex.type)} = 'epic'
    then ${columnOf(parentTicketRow, ticketIndex.ticketId)}
    else ${columnOf(parentTicketRow, ticketIndex.parent)} end
  from ${ticketIndex} as ${parentTicketRow}
  where ${columnOf(parentTicketRow, ticketIndex.projectId)} = ${columnOf(parentRow, ticketIndex.projectId)}
    and ${columnOf(parentTicketRow, ticketIndex.ticketId)} = ${columnOf(parentRow, ticketIndex.parent)}
), ${EPIC_SECTION_NONE}::text)`

const epicSectionCondition = (epics: ReadonlyArray<ParentFilter>) =>
  drizzleSql`${epicSection} = any(${drizzleSql.param([...epics])}::text[])`

const ticketParentSection = drizzleSql`coalesce((
  select ${columnOf(parentTicketRow, ticketIndex.ticketId)}
  from ${ticketIndex} as ${parentTicketRow}
  where ${columnOf(parentTicketRow, ticketIndex.projectId)} = ${columnOf(parentRow, ticketIndex.projectId)}
    and ${columnOf(parentTicketRow, ticketIndex.ticketId)} = ${columnOf(parentRow, ticketIndex.parent)}
    and ${columnOf(parentTicketRow, ticketIndex.type)} is distinct from 'epic'
), ${EPIC_SECTION_NONE}::text)`

const ticketParentSectionCondition = (parents: ReadonlyArray<ParentFilter>) =>
  drizzleSql`${ticketParentSection} = any(${drizzleSql.param([...parents])}::text[])`

const decodeTypeKey = Schema.decodeUnknownOption(TypeKey)

const linkedRow = drizzleSql`${drizzleSql.identifier("linked_tickets")}`

const relationEnds = {
  out: { self: "from_ticket_id", other: "to_ticket_id" },
  in: { self: "to_ticket_id", other: "from_ticket_id" }
} as const

const directedCountOf = (
  row: SQL,
  direction: keyof typeof relationEnds,
  kind: "blocked_by" | "duplicate_of",
  condition: SQL
) => {
  const { self, other } = relationEnds[direction]
  return drizzleSql<number>`(
  select count(*) from ${ticketRelationIndex} r
  join ${ticketIndex} as ${linkedRow}
    on ${columnOf(linkedRow, ticketIndex.projectId)} = r.project_id
    and ${columnOf(linkedRow, ticketIndex.ticketId)} = r.${drizzleSql.identifier(other)}
  where r.project_id = ${columnOf(row, ticketIndex.projectId)}
    and r.${drizzleSql.identifier(self)} = ${columnOf(row, ticketIndex.ticketId)}
    and r.kind = ${kind}
    and ${condition}
)`
}

const isOpenLinked = drizzleSql`${columnOf(linkedRow, ticketIndex.archivedAt)} is null
    and not ${finishedStatus(linkedRow)}`

const openBlockerCountOf = (row: SQL) =>
  directedCountOf(row, "out", "blocked_by", isOpenLinked)

const openCount = (links: TicketLinks["related"]) =>
  links.filter((link) => link.open).length

const baseEntryColumns = getTableColumns(ticketIndex)

type TicketIndexRow = typeof ticketIndex.$inferSelect

type NestKeySource = Readonly<{
  ticketId: string
  status: string
  sprintId: string | null
}>

type NestKeyFn = (row: NestKeySource) => string

const matchesMembers = (
  ticket: Readonly<{ ticketId: string; sprintId: string | null }>,
  members: TicketIndexMembers
) =>
  (members.sprints.length > 0 &&
    ticket.sprintId !== null &&
    members.sprints.includes(ticket.sprintId)) ||
  (members.tickets.length > 0 && members.tickets.includes(ticket.ticketId)) ||
  (members.outsideSprints !== null &&
    (ticket.sprintId === null ||
      !members.outsideSprints.includes(ticket.sprintId)))

const pageNestKeyFn = (
  section: TicketSection | undefined,
  sectionMembers: TicketIndexMembers | undefined
) => {
  if (section?.status !== undefined) {
    return ((row) => row.status) satisfies NestKeyFn
  }
  if (section?.groupId !== undefined && sectionMembers !== undefined) {
    return ((row) =>
      matchesMembers(row, sectionMembers)
        ? "true"
        : "false") satisfies NestKeyFn
  }
  return undefined
}

const sectionNestKeyFn = (sections: TicketIndexSectionsOptions["sections"]) => {
  if (sections === "status") return ((row) => row.status) satisfies NestKeyFn
  if (sections === "parent" || sections === "ticketParent") return undefined
  const restKey = sections.find((s) => s.members === undefined)?.key ?? ""
  const explicit = sections.filter(
    (s): s is Readonly<{ key: string; members: TicketIndexMembers }> =>
      s.members !== undefined
  )
  return ((row) => {
    for (const s of explicit) {
      if (matchesMembers(row, s.members)) return s.key
    }
    return restKey
  }) satisfies NestKeyFn
}

type HydrationFinishedRow = Readonly<{ project_id: string; slug: string }>
type HydrationParentRow = Readonly<{
  project_id: string
  ticket_id: string
  title: string
  type: string | null
}>
type HydrationChildRow = Readonly<{
  project_id: string
  parent: string
  ticket_id: string
  status: string
  sprint_id: string | null
}>
type HydrationRelationRow = Readonly<{
  project_id: string
  from_ticket_id: string
  to_ticket_id: string
  kind: "blocked_by" | "related" | "duplicate_of"
  from_status: string | null
  from_active: boolean | null
  to_status: string | null
  to_active: boolean | null
}>

const compareTicketIds = (
  a: Readonly<{ id: string }>,
  b: Readonly<{ id: string }>
) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const notEpic = drizzleSql`${ticketIndex.type} is distinct from ${EPIC_TYPE}`

const typeCondition = (types: ReadonlyArray<TypeFilter>) => {
  const keys = types.flatMap((type) => (type === NO_TYPE_FILTER ? [] : [type]))
  const conditions: Array<SQL> = []
  if (types.includes(NO_TYPE_FILTER))
    conditions.push(
      drizzleSql`(${ticketIndex.type} is null or ${ticketIndex.type} = ${LEGACY_NO_TYPE})`
    )
  if (keys.length > 0) conditions.push(inArray(ticketIndex.type, keys))
  return or(...conditions) ?? drizzleSql`false`
}

const attachableConditions = (attachable: TicketIndexAttachable | undefined) =>
  attachable === undefined
    ? []
    : [
        notEpic,
        ne(ticketIndex.ticketId, attachable.parent),
        drizzleSql`${ticketIndex.parent} is distinct from ${attachable.parent}`,
        ...(attachable.leavesOnly
          ? [
              drizzleSql`not exists (
                select 1 from ${ticketIndex} as ${childRow}
                where ${isChildRow}
              )`
            ]
          : [])
      ]

const escapedLikePattern = (value: string) =>
  `%${value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`

const statusCondition = (status: ReadonlyArray<string>) =>
  status.length === 0
    ? drizzleSql`false`
    : inArray(ticketIndex.status, [...status])

const parentCondition = (parents: ReadonlyArray<ParentFilter>) => {
  const parentIds = parents.filter((parent) => parent !== "none")
  const conditions: Array<SQL> = []
  if (parents.includes("none")) conditions.push(isNull(ticketIndex.parent))
  if (parentIds.length > 0) {
    conditions.push(inArray(ticketIndex.parent, parentIds))
  }
  return or(...conditions) ?? drizzleSql`false`
}

const ticketIdsCondition = (ticketIds: ReadonlyArray<string>) =>
  drizzleSql`${ticketIndex.ticketId} = any(${drizzleSql.param([...ticketIds])}::text[])`

const membersCondition = (
  members: TicketIndexMembers,
  row: SQL = parentRow
) => {
  const sprintId = columnOf(row, ticketIndex.sprintId)
  const parts = [
    ...(members.sprints.length === 0
      ? []
      : [
          drizzleSql`${sprintId} = any(${drizzleSql.param([...members.sprints])}::text[])`
        ]),
    ...(members.tickets.length === 0
      ? []
      : [
          drizzleSql`${columnOf(row, ticketIndex.ticketId)} = any(${drizzleSql.param([...members.tickets])}::text[])`
        ]),
    ...(members.outsideSprints === null
      ? []
      : [
          drizzleSql`(${sprintId} is null or ${sprintId} <> all(${drizzleSql.param([...members.outsideSprints])}::text[]))`
        ])
  ]
  return parts.length === 0
    ? drizzleSql`false`
    : drizzleSql`(${drizzleSql.join(parts, drizzleSql` or `)})`
}

const sectionConditions = (
  section: TicketSection | undefined,
  sectionMembers: TicketIndexMembers | undefined
) => [
  ...(section?.status === undefined ? [] : [statusCondition(section.status)]),
  ...(section?.parent === undefined
    ? []
    : [epicSectionCondition(section.parent)]),
  ...(section?.ticketParent === undefined
    ? []
    : [ticketParentSectionCondition(section.ticketParent)]),
  ...(sectionMembers === undefined ? [] : [membersCondition(sectionMembers)])
]

interface TicketWhereOptions {
  readonly viewerId: string
  readonly ticketIds?: ReadonlyArray<string>
  readonly members?: TicketIndexMembers
  readonly excludeTicketIds?: ReadonlyArray<string>
  readonly nestWithin?: NestWithin
}

type NestWithin = (row: SQL) => SQL

const nestKey = (within: NestWithin, row: SQL) =>
  drizzleSql`coalesce((${within(row)})::text, '')`

const pageNestWithin = (
  section: TicketSection | undefined,
  sectionMembers: TicketIndexMembers | undefined
) => {
  if (section?.status !== undefined) {
    return ((row) => columnOf(row, ticketIndex.status)) satisfies NestWithin
  }
  if (section?.groupId !== undefined && sectionMembers !== undefined) {
    return ((row) => membersCondition(sectionMembers, row)) satisfies NestWithin
  }
  return undefined
}

const ticketWhereConditions = (
  project: TicketProject,
  query: TicketFilter & Pick<TicketListQuery, "q">,
  options: TicketWhereOptions
) => {
  const filter = query
  const conditions: Array<SQL> = [
    eq(ticketIndex.projectId, project.projectId),
    filter?.archived === true
      ? isNotNull(ticketIndex.archivedAt)
      : isNull(ticketIndex.archivedAt)
  ]
  if (options.ticketIds !== undefined) {
    conditions.push(ticketIdsCondition(options.ticketIds))
  }
  if (options.members !== undefined) {
    conditions.push(membersCondition(options.members))
  }
  if (options.excludeTicketIds && options.excludeTicketIds.length > 0) {
    conditions.push(
      drizzleSql`${ticketIndex.ticketId} <> all(${drizzleSql.param([
        ...options.excludeTicketIds
      ])}::text[])`
    )
  }
  if (filter?.status !== undefined) {
    conditions.push(statusCondition(filter.status))
  }
  if (filter?.type !== undefined) {
    conditions.push(typeCondition(filter.type))
  }
  if (filter?.excludeType !== undefined && filter.excludeType.length > 0) {
    conditions.push(
      drizzleSql`(${typeCondition(filter.excludeType)}) is not true`
    )
  }
  if (filter?.assignee !== undefined) {
    const assignees = filter.assignee.map((assignee) =>
      assignee === "mine" ? options.viewerId : assignee
    )
    const requestedIds = assignees.filter(
      (assignee) => assignee !== "unassigned"
    )
    const assigneeConditions: Array<SQL> = []
    if (assignees.includes("unassigned")) {
      assigneeConditions.push(
        drizzleSql`cardinality(${ticketIndex.assignees}) = 0`
      )
    }
    if (requestedIds.length > 0) {
      assigneeConditions.push(
        arrayOverlaps(ticketIndex.assignees, [
          ...requestedIds,
          ...requestedIds.flatMap(agentAssigneeIds)
        ])
      )
    }
    conditions.push(or(...assigneeConditions) ?? drizzleSql`false`)
  }
  if (filter?.tags !== undefined) {
    conditions.push(
      filter.tags.length === 0
        ? drizzleSql`false`
        : arrayOverlaps(ticketIndex.tags, [...filter.tags])
    )
  }
  if (filter?.hasBranch !== undefined) {
    conditions.push(
      filter.hasBranch
        ? isNotNull(ticketIndex.branch)
        : isNull(ticketIndex.branch)
    )
  }
  if (filter?.hasPr !== undefined) {
    conditions.push(
      filter.hasPr ? isNotNull(ticketIndex.pr) : isNull(ticketIndex.pr)
    )
  }
  if (filter?.parent !== undefined) {
    conditions.push(parentCondition(filter.parent))
  }
  if (filter?.blocked !== undefined) {
    conditions.push(
      filter.blocked
        ? drizzleSql`${openBlockerCountOf(parentRow)} > 0`
        : drizzleSql`${openBlockerCountOf(parentRow)} = 0`
    )
  }
  if (filter?.flagged !== undefined) {
    conditions.push(
      filter.flagged
        ? isNotNull(ticketIndex.flaggedAt)
        : isNull(ticketIndex.flaggedAt)
    )
  }
  if (filter?.subTickets === "nested") {
    const matchingParents = and(
      notEpic,
      ...ticketWhereConditions(
        project,
        { ...query, subTickets: "flat" },
        options
      )
    )
    const within = options.nestWithin
    conditions.push(
      within === undefined
        ? drizzleSql`not (${ticketIndex.parent} is not null and ${ticketIndex.parent} in (
            select ${ticketIndex.ticketId} from ${ticketIndex} where ${matchingParents}
          ))`
        : drizzleSql`not (${ticketIndex.parent} is not null and (${ticketIndex.parent}, ${nestKey(within, parentRow)}) in (
            select ${ticketIndex.ticketId}, ${nestKey(within, parentRow)} from ${ticketIndex} where ${matchingParents}
          ))`
    )
  }
  if (filter?.updatedAfter !== undefined) {
    conditions.push(gt(ticketIndex.updatedAt, filter.updatedAfter))
  }
  if (filter?.estimate !== undefined) {
    conditions.push(
      or(...filter.estimate.map(estimateFilterCondition)) ?? drizzleSql`false`
    )
  }
  if (filter?.due !== undefined) {
    conditions.push(
      or(
        ...filter.due.map((value) =>
          dueFilterCondition(value, options.viewerId)
        )
      ) ?? drizzleSql`false`
    )
  }
  const search = searchCondition(query.q)
  if (search) conditions.push(search)
  return conditions
}

const searchCondition = (q: string | undefined) => {
  const needle = q?.trim()
  if (!needle) return undefined
  const pattern = escapedLikePattern(foldForSearch(needle))
  return or(
    drizzleSql`replace(lower(${ticketIndex.title}), 'ς', 'σ') like ${pattern}`,
    drizzleSql`lower(${ticketIndex.ticketId}) like ${pattern}`
  )
}

const TICKET_INDEX_PUBLISH_RETRY_BASE = "50 millis"
const TICKET_INDEX_PUBLISH_RETRY_BUDGET = "1 second"

const make = Effect.gen(function* () {
  const db = yield* Db
  const sql = yield* SqlClient.SqlClient
  const repairs = yield* TicketIndexRepairs.TicketIndexRepairs

  const projectFor = Effect.fn("TicketIndex.projectFor")(function* (
    orgSlug: string,
    slug: string
  ) {
    const rows = yield* db
      .select({
        orgSlug: organization.slug,
        organizationId: projectIndex.organizationId,
        projectId: projectIndex.id,
        slug: projectIndex.slug
      })
      .from(projectIndex)
      .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
      .where(
        and(
          eq(organization.slug, orgSlug),
          eq(projectIndex.slug, slug),
          publishedProject()
        )
      )
      .limit(1)
      .pipe(Effect.orDie)
    const row = rows[0]
    return row ?? (yield* new NotFound())
  })

  const toGitEntry = (row: TicketIndexRow) => ({
    id: makeTicketId(row.ticketId),
    title: row.title,
    status: TicketStatus.make(row.status),
    type: row.type === LEGACY_NO_TYPE ? null : row.type,
    priority: row.priority,
    rank: TicketRank.make(row.rank),
    estimate: estimateFromIndex(row.estimateUnit, row.estimateValue),
    due: row.due,
    tags: row.tags.map((tag) => makeTagName(tag)),
    repoId: row.repoId,
    branch: row.branch,
    pr: row.pr,
    prState: row.prState,
    prDraft: row.prDraft,
    prBase: row.prBase,
    lastTransitionedPr: row.lastTransitionedPr,
    ignoredBranches: row.ignoredBranches,
    branchDeletedAt: row.branchDeletedAt,
    checks: row.checks,
    checksHeadSha: row.checksHeadSha,
    checksUpdatedAt: row.checksUpdatedAt,
    assignees: row.assignees,
    flag: flagFromIndex(row),
    archivedAt: row.archivedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  })

  const hydrateEntries = Effect.fn("TicketIndex.hydrateEntries")(function* (
    rows: ReadonlyArray<TicketIndexRow>,
    nestKeyFn?: NestKeyFn
  ) {
    if (rows.length === 0) return [] as ReadonlyArray<TicketIndexEntry>
    const projectIdSet = new Set<string>()
    const ticketIdSet = new Set<string>()
    const rowByKey = new Map<string, TicketIndexRow>()
    const parentInfoByKey = new Map<
      string,
      Readonly<{ title: string; type: string | null }>
    >()
    const missingParentIds = new Set<string>()

    for (const row of rows) {
      projectIdSet.add(row.projectId)
      ticketIdSet.add(row.ticketId)
      const key = `${row.projectId}\0${row.ticketId}`
      rowByKey.set(key, row)
      parentInfoByKey.set(key, { title: row.title, type: row.type })
    }
    for (const row of rows) {
      if (row.parent !== null) {
        const parentKey = `${row.projectId}\0${row.parent}`
        if (!parentInfoByKey.has(parentKey)) {
          missingParentIds.add(row.parent)
        }
      }
    }

    const projectIds = [...projectIdSet]
    const ticketIds = [...ticketIdSet]
    const parentIds = [...missingParentIds]

    const finishedQuery = sql<HydrationFinishedRow>`
      select project_id, slug
      from project_status
      where project_id = any(${projectIds}::uuid[])
        and phase = 'finished'
    `
    const childrenQuery = sql<HydrationChildRow>`
      select project_id, parent, ticket_id, status, sprint_id
      from ticket_index
      where project_id = any(${projectIds}::uuid[])
        and parent = any(${ticketIds}::text[])
        and archived_at is null
    `
    const relationsQuery = sql<HydrationRelationRow>`
      select
        r.project_id,
        r.from_ticket_id,
        r.to_ticket_id,
        r.kind,
        f.status as from_status,
        f.archived_at is null as from_active,
        t.status as to_status,
        t.archived_at is null as to_active
      from ticket_relation_index r
      join ticket_index f
        on f.project_id = r.project_id
        and f.ticket_id = r.from_ticket_id
      join ticket_index t
        on t.project_id = r.project_id
        and t.ticket_id = r.to_ticket_id
      where r.project_id = any(${projectIds}::uuid[])
        and (
          r.from_ticket_id = any(${ticketIds}::text[])
          or r.to_ticket_id = any(${ticketIds}::text[])
        )
    `
    const [finishedRows, childrenRows, relationRows, parentRows] =
      yield* Effect.all(
        [
          finishedQuery,
          childrenQuery,
          relationsQuery,
          parentIds.length === 0
            ? Effect.succeed([] as ReadonlyArray<HydrationParentRow>)
            : sql<HydrationParentRow>`
                select project_id, ticket_id, title, type
                from ticket_index
                where project_id = any(${projectIds}::uuid[])
                  and ticket_id = any(${parentIds}::text[])
              `
        ],
        { concurrency: "unbounded" }
      ).pipe(Effect.orDie)

    const finishedSet = new Set<string>()
    for (const f of finishedRows) {
      finishedSet.add(`${f.project_id}\0${f.slug}`)
    }
    const isFinished = (projectId: string, status: string) =>
      status === "done" || finishedSet.has(`${projectId}\0${status}`)

    for (const p of parentRows) {
      parentInfoByKey.set(`${p.project_id}\0${p.ticket_id}`, {
        title: p.title,
        type: p.type
      })
    }

    const subTotals = new Map<string, number>()
    const subDone = new Map<string, number>()
    const subInSection = new Map<string, number>()
    const parentNestKey = new Map<string, string>()
    if (nestKeyFn !== undefined) {
      for (const [key, row] of rowByKey) {
        parentNestKey.set(key, nestKeyFn(row))
      }
    }

    for (const c of childrenRows) {
      const parentKey = `${c.project_id}\0${c.parent}`
      if (!rowByKey.has(parentKey)) continue
      subTotals.set(parentKey, (subTotals.get(parentKey) ?? 0) + 1)
      if (isFinished(c.project_id, c.status)) {
        subDone.set(parentKey, (subDone.get(parentKey) ?? 0) + 1)
      }
      if (nestKeyFn !== undefined) {
        const childNest = nestKeyFn({
          ticketId: c.ticket_id,
          status: c.status,
          sprintId: c.sprint_id
        })
        if (childNest === parentNestKey.get(parentKey)) {
          subInSection.set(parentKey, (subInSection.get(parentKey) ?? 0) + 1)
        }
      }
    }

    const blockedByMap = new Map<
      string,
      Array<Readonly<{ id: TicketId; open: boolean }>>
    >()
    const blockingMap = new Map<
      string,
      Array<Readonly<{ id: TicketId; open: boolean }>>
    >()
    const relatedMap = new Map<string, Map<string, boolean>>()
    const duplicateCounts = new Map<string, number>()

    for (const r of relationRows) {
      const fromKey = `${r.project_id}\0${r.from_ticket_id}`
      const toKey = `${r.project_id}\0${r.to_ticket_id}`
      if (r.kind === "blocked_by") {
        if (rowByKey.has(fromKey) && r.to_status !== null) {
          const list = blockedByMap.get(fromKey) ?? []
          list.push({
            id: makeTicketId(r.to_ticket_id),
            open: Boolean(r.to_active) && !isFinished(r.project_id, r.to_status)
          })
          blockedByMap.set(fromKey, list)
        }
        if (rowByKey.has(toKey) && r.from_status !== null) {
          const list = blockingMap.get(toKey) ?? []
          list.push({
            id: makeTicketId(r.from_ticket_id),
            open:
              Boolean(r.from_active) && !isFinished(r.project_id, r.from_status)
          })
          blockingMap.set(toKey, list)
        }
      } else if (r.kind === "related") {
        if (rowByKey.has(fromKey) && r.to_status !== null) {
          let map = relatedMap.get(fromKey)
          if (map === undefined) {
            map = new Map()
            relatedMap.set(fromKey, map)
          }
          map.set(r.to_ticket_id, Boolean(r.to_active))
        }
        if (rowByKey.has(toKey) && r.from_status !== null) {
          let map = relatedMap.get(toKey)
          if (map === undefined) {
            map = new Map()
            relatedMap.set(toKey, map)
          }
          map.set(r.from_ticket_id, Boolean(r.from_active))
        }
      } else if (r.kind === "duplicate_of") {
        if (rowByKey.has(toKey) && r.from_status !== null) {
          duplicateCounts.set(toKey, (duplicateCounts.get(toKey) ?? 0) + 1)
        }
      }
    }

    return rows.map((row) => {
      const key = `${row.projectId}\0${row.ticketId}`
      const parentInfo =
        row.parent === null
          ? undefined
          : parentInfoByKey.get(`${row.projectId}\0${row.parent}`)
      const blockedBy = (blockedByMap.get(key) ?? []).toSorted(compareTicketIds)
      const blocking = (blockingMap.get(key) ?? []).toSorted(compareTicketIds)
      const relEntries = relatedMap.get(key)
      const related =
        relEntries === undefined
          ? []
          : [...relEntries.entries()]
              .map(([id, open]) => ({ id: makeTicketId(id), open }))
              .toSorted(compareTicketIds)
      const links: TicketLinks = { blockedBy, blocking, related }
      return {
        ...toGitEntry(row),
        parent:
          row.parent === null || parentInfo === undefined
            ? null
            : {
                id: makeTicketId(row.parent),
                title: parentInfo.title,
                type: Option.getOrNull(decodeTypeKey(parentInfo.type))
              },
        subTicketCount: subTotals.get(key) ?? 0,
        subTicketDoneCount: subDone.get(key) ?? 0,
        ...(nestKeyFn === undefined
          ? {}
          : { subTicketsInSection: subInSection.get(key) ?? 0 }),
        openBlockerCount: openCount(blockedBy),
        openBlockingCount: openCount(blocking),
        relatedCount: openCount(related),
        duplicateCount: duplicateCounts.get(key) ?? 0,
        links
      } satisfies TicketIndexEntry
    })
  })

  const detailMeta = Effect.fn("TicketIndex.detailMeta")(function* (
    project: TicketProject,
    ticketIds: ReadonlyArray<string>
  ) {
    if (ticketIds.length === 0) {
      return new Map<string, TicketDetailMeta>()
    }
    const ids = [...ticketIds]
    const [ticketRows, childRows] = yield* Effect.all(
      [
        sql<
          Readonly<{
            ticket_id: string
            title: string
            status: string
            type: string | null
            branch_deleted_at: Date | null
          }>
        >`
          select ticket_id, title, status, type, branch_deleted_at
          from ticket_index
          where project_id = ${project.projectId}::uuid
            and ticket_id = any(${ids}::text[])
        `,
        sql<
          Readonly<{
            parent: string
            total: number
            done: number
          }>
        >`
          select
            c.parent,
            count(*)::int as total,
            count(*) filter (
              where c.status = 'done'
                or exists (
                  select 1 from project_status s
                  where s.project_id = c.project_id
                    and s.slug = c.status
                    and s.phase = 'finished'
                )
            )::int as done
          from ticket_index c
          where c.project_id = ${project.projectId}::uuid
            and c.parent = any(${ids}::text[])
            and c.archived_at is null
          group by c.parent
        `
      ],
      { concurrency: "unbounded" }
    ).pipe(Effect.orDie)
    const childCounts = new Map<
      string,
      Readonly<{ total: number; done: number }>
    >()
    for (const c of childRows) {
      childCounts.set(c.parent, {
        total: Number(c.total),
        done: Number(c.done)
      })
    }
    const result = new Map<string, TicketDetailMeta>()
    for (const row of ticketRows) {
      const counts = childCounts.get(row.ticket_id)
      result.set(row.ticket_id, {
        id: makeTicketId(row.ticket_id),
        title: row.title,
        status: TicketStatus.make(row.status),
        type: Option.getOrNull(decodeTypeKey(row.type)),
        branchDeletedAt: row.branch_deleted_at,
        subTicketCount: counts?.total ?? 0,
        subTicketDoneCount: counts?.done ?? 0
      })
    }
    return result
  })

  const list = Effect.fn("TicketIndex.list")(function* (
    project: TicketProject,
    ticketIds?: ReadonlyArray<string>
  ) {
    if (ticketIds !== undefined && ticketIds.length === 0) {
      return []
    }
    const where =
      ticketIds === undefined
        ? eq(ticketIndex.projectId, project.projectId)
        : and(
            eq(ticketIndex.projectId, project.projectId),
            ticketIdsCondition(ticketIds)
          )
    const rows = yield* db
      .select(baseEntryColumns)
      .from(ticketIndex)
      .where(where)
      .pipe(Effect.orDie)
    return yield* hydrateEntries(rows)
  })

  const gitEntries = Effect.fn("TicketIndex.gitEntries")(function* (
    project: TicketProject
  ) {
    return yield* db
      .select()
      .from(ticketIndex)
      .where(eq(ticketIndex.projectId, project.projectId))
      .pipe(
        Effect.map((rows) => rows.map(toGitEntry)),
        Effect.orDie
      )
  })

  const archivedIds = Effect.fn("TicketIndex.archivedIds")(function* (
    project: TicketProject
  ) {
    const rows = yield* db
      .select({ ticketId: ticketIndex.ticketId })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          isNotNull(ticketIndex.archivedAt)
        )
      )
      .pipe(Effect.orDie)
    return rows.map((row) => row.ticketId)
  })

  const titles = Effect.fn("TicketIndex.titles")(function* (
    project: TicketProject
  ) {
    const rows = yield* db
      .select({
        ticketId: ticketIndex.ticketId,
        title: ticketIndex.title,
        status: ticketIndex.status,
        type: ticketIndex.type
      })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          isNull(ticketIndex.archivedAt)
        )
      )
      .pipe(Effect.orDie)
    return rows.map((row) => ({
      id: makeTicketId(row.ticketId),
      title: row.title,
      status: TicketStatus.make(row.status),
      type: row.type === LEGACY_NO_TYPE ? null : row.type
    }))
  })

  const query = Effect.fn("TicketIndex.query")(function* (
    project: TicketProject,
    ticketQuery: TicketPageQuery,
    options: TicketIndexQueryOptions
  ) {
    if (options.ticketIds?.length === 0) return []
    const expression = ticketSortExpression(ticketQuery.sort)
    const nestWithin = pageNestWithin(
      ticketQuery.section,
      options.sectionMembers
    )
    const conditions = [
      ...ticketWhereConditions(project, ticketQuery, {
        ...options,
        nestWithin
      }),
      ...sectionConditions(ticketQuery.section, options.sectionMembers),
      ...attachableConditions(options.attachableTo),
      ticketCursorCondition(ticketQuery, expression)
    ].filter((condition) => condition !== undefined)
    const nestKeyFn = pageNestKeyFn(ticketQuery.section, options.sectionMembers)
    const rows = yield* db
      .select({
        ...baseEntryColumns,
        sortValue: expression
      })
      .from(ticketIndex)
      .where(and(...conditions))
      .orderBy(
        ...(ticketQuery.sort.dir === "asc"
          ? [asc(expression), asc(ticketIndex.ticketId)]
          : [desc(expression), desc(ticketIndex.ticketId)])
      )
      .limit(Math.max(1, options.limit))
      .pipe(Effect.orDie)
    const entries = yield* hydrateEntries(rows, nestKeyFn)
    return rows.map(({ sortValue, ticketId }, index) => {
      const value = sortValueText(sortValue)
      return {
        entry: entries[index]!,
        sortValue: value,
        orderKey: toOrderKey(value, ticketId)
      }
    })
  })

  const sectionExpression = (
    sections: TicketIndexSectionsOptions["sections"],
    row: SQL = parentRow
  ) => {
    if (sections === "status") return columnOf(row, ticketIndex.status)
    if (sections === "parent") return epicSection
    if (sections === "ticketParent") return ticketParentSection
    const rest = sections.find((section) => section.members === undefined)
    const branches = sections.flatMap((section) =>
      section.members === undefined
        ? []
        : [
            drizzleSql`when ${membersCondition(section.members, row)} then ${section.key}::text`
          ]
    )
    const fallback =
      rest === undefined ? drizzleSql`null` : drizzleSql`${rest.key}::text`
    return branches.length === 0
      ? fallback
      : drizzleSql`case ${drizzleSql.join(branches, drizzleSql` `)} else ${fallback} end`
  }

  const querySections = Effect.fn("TicketIndex.querySections")(function* (
    project: TicketProject,
    ticketQuery: TicketListQuery,
    options: TicketIndexSectionsOptions
  ) {
    if (options.ticketIds?.length === 0) return new Map()
    const section = sectionExpression(options.sections)
    const sections = options.sections
    const nestWithin: NestWithin | undefined =
      sections === "parent" || sections === "ticketParent"
        ? undefined
        : (row) => sectionExpression(sections, row)
    const whereOptions = { ...options, nestWithin }
    const explicitIds =
      typeof sections !== "string" &&
      sections.every((entry) => entry.members !== undefined)
        ? [
            or(
              ...sections.flatMap((entry) =>
                entry.members === undefined
                  ? []
                  : [membersCondition(entry.members)]
              )
            ) ?? drizzleSql`false`
          ]
        : []
    const expression = ticketSortExpression(ticketQuery.sort)
    const ascending = ticketQuery.sort.dir === "asc"
    const limit = Math.max(1, options.limit)
    const where = and(
      ...ticketWhereConditions(project, ticketQuery, whereOptions),
      ...explicitIds
    )
    const pages = Effect.gen(function* () {
      const ranked = db
        .select({
          ticketId: ticketIndex.ticketId,
          section: drizzleSql<string | null>`${section}`.as("section"),
          position: drizzleSql<number>`row_number() over (
            partition by ${section}
            order by ${expression} ${ascending ? drizzleSql`asc` : drizzleSql`desc`},
              ${ticketIndex.ticketId} ${ascending ? drizzleSql`asc` : drizzleSql`desc`}
          )`
            .mapWith(Number)
            .as("position")
        })
        .from(ticketIndex)
        .where(where)
        .as("ranked")
      const rows = yield* db
        .select({ ticketId: ranked.ticketId, section: ranked.section })
        .from(ranked)
        .where(and(isNotNull(ranked.section), lte(ranked.position, limit)))
        .orderBy(asc(ranked.section), asc(ranked.position))
      const bySection = new Map<string, Array<string>>()
      for (const row of rows) {
        if (row.section === null) continue
        const ids = bySection.get(row.section)
        if (ids === undefined) bySection.set(row.section, [row.ticketId])
        else ids.push(row.ticketId)
      }
      return [...bySection]
    })
    const counts = db
      .select({
        section: drizzleSql<string | null>`${section}`,
        status: ticketIndex.status,
        total: drizzleCount()
      })
      .from(ticketIndex)
      .where(
        and(
          ...ticketWhereConditions(
            project,
            { ...ticketQuery, status: undefined },
            whereOptions
          ),
          ...explicitIds
        )
      )
      .groupBy(drizzleSql`1`, drizzleSql`2`)
    return yield* Effect.gen(function* () {
      const [pageIds, countRows] = yield* Effect.all([pages, counts], {
        concurrency: 2
      })
      const ids = pageIds.flatMap(([, ids]) => ids)
      const rows =
        ids.length === 0
          ? []
          : yield* db
              .select({
                ...baseEntryColumns,
                sortValue: drizzleSql<string | Date>`${expression}`.as(
                  "sort_value"
                )
              })
              .from(ticketIndex)
              .where(
                and(
                  eq(ticketIndex.projectId, project.projectId),
                  ticketIdsCondition(ids)
                )
              )
      const hydrated = yield* hydrateEntries(rows, sectionNestKeyFn(sections))
      const byId = new Map(
        rows.map((row, index) => [
          row.ticketId,
          { entry: hydrated[index]!, sortValue: row.sortValue }
        ])
      )
      const out = new Map<
        string,
        {
          counts: { total: number; byStatus: Record<string, number> }
          entries: Array<TicketIndexQueryEntry>
        }
      >()
      const at = (key: string) => {
        let current = out.get(key)
        if (current === undefined) {
          current = { counts: { total: 0, byStatus: {} }, entries: [] }
          out.set(key, current)
        }
        return current
      }
      for (const row of countRows) {
        if (row.section === null) continue
        const current = at(row.section)
        current.counts.byStatus[row.status] = row.total
        current.counts.total += row.total
      }
      for (const [key, sectionIds] of pageIds) {
        for (const id of sectionIds) {
          const found = byId.get(id)
          if (found === undefined) continue
          const value = sortValueText(found.sortValue)
          at(key).entries.push({
            entry: found.entry,
            sortValue: value,
            orderKey: toOrderKey(value, found.entry.id)
          })
        }
      }
      return out
    }).pipe(Effect.orDie)
  })

  const sequence = Effect.fn("TicketIndex.sequence")(function* (
    project: TicketProject,
    ticketQuery: TicketListQuery,
    options: TicketIndexSequenceOptions
  ) {
    const order = options.sections
    const sections = TicketIndexSectionOrder.$is("explicit")(order)
      ? order.sections
      : order._tag
    const nestWithin: NestWithin | undefined =
      options.within.nestAcrossSections === true ||
      sections === "parent" ||
      sections === "ticketParent"
        ? undefined
        : (row) => sectionExpression(sections, row)
    const ordinal = TicketIndexSectionOrder.$is("status")(order)
      ? drizzleSql`coalesce((
            select array_position(enum_range(null::status_phase), ${projectStatus.phase})::text || ${projectStatus.orderKey}
            from ${projectStatus}
            where ${projectStatus.projectId} = ${ticketIndex.projectId}
              and ${projectStatus.slug} = ${ticketIndex.status}
          ), '') collate "C"`
      : drizzleSql`array_position(${drizzleSql.param(
          TicketIndexSectionOrder.$is("explicit")(order)
            ? order.sections.map((section) => section.key)
            : [...order.keys]
        )}::text[], ${sectionExpression(sections)})`
    const { sort } = options.within
    const dir = sort.dir === "asc" ? drizzleSql`asc` : drizzleSql`desc`
    const withinExpression = ticketSortExpression(sort)
    return yield* db
      .select({ id: ticketIndex.ticketId, title: ticketIndex.title })
      .from(ticketIndex)
      .where(
        and(
          ...ticketWhereConditions(project, ticketQuery, {
            ...options,
            nestWithin
          }),
          drizzleSql`${ordinal} is not null`
        )
      )
      .orderBy(
        drizzleSql`${ordinal} asc, ${withinExpression} ${dir}, ${ticketIndex.ticketId} ${dir}`
      )
      .pipe(
        Effect.map((rows) =>
          rows.map((row) => ({ id: makeTicketId(row.id), title: row.title }))
        ),
        Effect.orDie
      )
  })

  const projectsFor = Effect.fn("TicketIndex.projectsFor")(function* (
    orgSlug: string,
    slugs: ReadonlyArray<string>
  ) {
    if (slugs.length === 0) return []
    return yield* db
      .select({
        orgSlug: organization.slug,
        organizationId: projectIndex.organizationId,
        projectId: projectIndex.id,
        slug: projectIndex.slug
      })
      .from(projectIndex)
      .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
      .where(
        and(
          eq(organization.slug, orgSlug),
          inArray(projectIndex.slug, [...slugs])
        )
      )
      .pipe(Effect.orDie)
  })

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
          entry: entries[index]!,
          sortValue: row.updatedAt.toISOString(),
          row
        }
      ]
    })
  }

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
    const entries = yield* hydrateEntries(rows)
    return orgEntriesOf(projects, rows, entries).map(({ row, ...entry }) => ({
      ...entry,
      sortValue: sortValueText(row.sortValue)
    }))
  })

  const finishedTicket = finishedStatus(parentRow)

  const dueSoon = (viewerId: string) =>
    drizzleSql`(${ticketIndex.due} <= ${viewerToday(viewerId)} + ${DUE_SOON_DAYS}::int and not ${finishedTicket})`

  const assignedConditions = (scope: TicketIndexAssignedScope) => [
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

  const countAssignedByStatus = Effect.fn("TicketIndex.countAssignedByStatus")(
    function* (
      projects: ReadonlyArray<TicketProject>,
      scope: TicketIndexAssignedScope
    ) {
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

  const assignedPerProject = Effect.fn("TicketIndex.assignedPerProject")(
    function* (
      projects: ReadonlyArray<TicketProject>,
      scope: TicketIndexAssignedScope & Readonly<{ perProject: number }>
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
      const hydrated = yield* hydrateEntries(rows)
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
        const row = rows[i]!
        const project = projectsById.get(row.projectId)
        if (!project) continue
        const entry = hydrated[i]!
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

  const assignedTo = Effect.fn("TicketIndex.assignedTo")(function* (
    projects: ReadonlyArray<TicketProject>,
    options: TicketIndexAssignedOptions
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

  const touchedSelectColumns = sql.literal(`
    t.organization_id as "organizationId",
    t.project_id as "projectId",
    t.ticket_id as "ticketId",
    t.title,
    t.status,
    t.type,
    t.priority,
    t.rank,
    t.estimate_unit as "estimateUnit",
    t.estimate_value as "estimateValue",
    t.due::text as "due",
    t.tags,
    t.assignees,
    t.parent,
    t.sprint_id as "sprintId",
    t.repo_id as "repoId",
    t.moved_from as "movedFrom",
    t.branch,
    t.pr,
    t.pr_state as "prState",
    t.pr_draft as "prDraft",
    t.pr_updated_at as "prUpdatedAt",
    t.pr_base as "prBase",
    t.last_transitioned_pr as "lastTransitionedPr",
    t.ignored_branches as "ignoredBranches",
    t.branch_deleted_at as "branchDeletedAt",
    t.checks,
    t.checks_head_sha as "checksHeadSha",
    t.checks_updated_at as "checksUpdatedAt",
    t.archived_at as "archivedAt",
    t.flag_reason as "flagReason",
    t.flagged_by as "flaggedBy",
    t.flagged_at as "flaggedAt",
    t.created_by as "createdBy",
    t.created_at as "createdAt",
    t.updated_at as "updatedAt",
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

  const touchedBy = Effect.fn("TicketIndex.touchedBy")(function* (
    projects: ReadonlyArray<TicketProject>,
    options: TicketIndexTouchedOptions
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
    const hydrated = yield* hydrateEntries(rows)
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

  const rankCollated = drizzleSql`${ticketIndex.rank} collate "C"`

  const topRank = Effect.fn("TicketIndex.topRank")(function* (
    project: TicketProject
  ) {
    const rows = yield* db
      .select({ rank: ticketIndex.rank })
      .from(ticketIndex)
      .where(eq(ticketIndex.projectId, project.projectId))
      .orderBy(asc(rankCollated))
      .limit(1)
      .pipe(Effect.orDie)
    const rank = rows[0]?.rank
    return rank === undefined ? null : TicketRank.make(rank)
  })

  const rankGap = Effect.fn("TicketIndex.rankGap")(function* (
    project: TicketProject,
    anchorId: string,
    side: "after" | "before",
    excludeId: string
  ) {
    const anchor = (yield* db
      .select({ rank: ticketIndex.rank })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          eq(ticketIndex.ticketId, anchorId)
        )
      )
      .limit(1)
      .pipe(Effect.orDie))[0]
    if (anchor === undefined) return null
    const neighbor = (yield* db
      .select({ rank: ticketIndex.rank })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          ne(ticketIndex.ticketId, excludeId),
          side === "after"
            ? drizzleSql`${rankCollated} > ${anchor.rank} collate "C"`
            : drizzleSql`${rankCollated} < ${anchor.rank} collate "C"`
        )
      )
      .orderBy(side === "after" ? asc(rankCollated) : desc(rankCollated))
      .limit(1)
      .pipe(Effect.orDie))[0]
    const anchorRank = TicketRank.make(anchor.rank)
    const neighborRank =
      neighbor === undefined ? null : TicketRank.make(neighbor.rank)
    return side === "after"
      ? { lower: anchorRank, upper: neighborRank }
      : { lower: neighborRank, upper: anchorRank }
  })

  const orderKeyFor = Effect.fn("TicketIndex.orderKeyFor")(function* (
    project: TicketProject,
    ticketId: string,
    sort: TicketSort
  ) {
    return yield* db
      .select({ sortValue: ticketSortExpression(sort) })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          eq(ticketIndex.ticketId, ticketId)
        )
      )
      .limit(1)
      .pipe(
        Effect.map((rows) => {
          const row = rows[0]
          return row === undefined
            ? null
            : toOrderKey(sortValueText(row.sortValue), ticketId)
        }),
        Effect.orDie
      )
  })

  const count = Effect.fn("TicketIndex.count")(function* (
    project: TicketProject,
    ticketQuery: TicketCountQuery,
    options: TicketIndexCountOptions
  ) {
    if (options.ticketIds?.length === 0) {
      return { total: 0, byStatus: {} }
    }
    return yield* db
      .select({
        status: ticketIndex.status,
        total: drizzleCount()
      })
      .from(ticketIndex)
      .where(and(...ticketWhereConditions(project, ticketQuery, options)))
      .groupBy(ticketIndex.status)
      .pipe(
        Effect.map((rows) => {
          const byStatus: Record<string, number> = {}
          let total = 0
          for (const row of rows) {
            byStatus[row.status] = row.total
            total += row.total
          }
          return { total, byStatus }
        }),
        Effect.orDie
      )
  })

  const sprintTickets = Effect.fn("TicketIndex.sprintTickets")(function* (
    project: TicketProject,
    sprintIds?: ReadonlyArray<string>
  ) {
    if (sprintIds !== undefined && sprintIds.length === 0) return []
    return yield* db
      .select({
        ticketId: ticketIndex.ticketId,
        sprintId: ticketIndex.sprintId,
        status: ticketIndex.status,
        estimateUnit: ticketIndex.estimateUnit,
        estimateValue: ticketIndex.estimateValue,
        archivedAt: ticketIndex.archivedAt
      })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          sprintIds === undefined
            ? isNotNull(ticketIndex.sprintId)
            : inArray(ticketIndex.sprintId, [...sprintIds])
        )
      )
      .orderBy(
        drizzleSql`${ticketIndex.rank} collate "C"`,
        asc(ticketIndex.ticketId)
      )
      .pipe(
        Effect.map((rows) =>
          rows.flatMap((row) =>
            row.sprintId === null
              ? []
              : [
                  {
                    id: makeTicketId(row.ticketId),
                    sprintId: makeGroupId(row.sprintId),
                    status: TicketStatus.make(row.status),
                    estimate: estimateFromIndex(
                      row.estimateUnit,
                      row.estimateValue
                    ),
                    archived: row.archivedAt !== null
                  }
                ]
          )
        ),
        Effect.orDie
      )
  })

  const listIds = Effect.fn("TicketIndex.listIds")(function* (
    project: TicketProject
  ) {
    return yield* db
      .select({ ticketId: ticketIndex.ticketId })
      .from(ticketIndex)
      .where(eq(ticketIndex.projectId, project.projectId))
      .pipe(
        Effect.map((rows) => rows.map((row) => row.ticketId)),
        Effect.orDie
      )
  })

  const existingIds = Effect.fn("TicketIndex.existingIds")(function* (
    project: TicketProject,
    ticketIds: ReadonlyArray<string>
  ) {
    if (ticketIds.length === 0) return new Set<string>()
    return yield* db
      .select({ ticketId: ticketIndex.ticketId })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          inArray(ticketIndex.ticketId, [...ticketIds])
        )
      )
      .pipe(
        Effect.map((rows) => new Set(rows.map((row) => row.ticketId))),
        Effect.orDie
      )
  })

  const mentionableIds = Effect.fn("TicketIndex.mentionableIds")(function* (
    project: TicketProject,
    mentionIds: ReadonlyArray<string>
  ) {
    if (mentionIds.length === 0) return new Set<string>()
    const targets = mentionIds.map((mentionId) => {
      const target = parseTicketMentionId(mentionId)
      return {
        mentionId,
        projectSlug: target.projectSlug ?? project.slug,
        ticketId: target.ticketId
      }
    })
    const keyOf = (target: (typeof targets)[number]) =>
      formatMovedFrom(target.projectSlug, target.ticketId)
    const keys = [...new Set(targets.map(keyOf))]
    const slugs = [...new Set(targets.map((target) => target.projectSlug))]
    const projectRows = yield* db
      .select({ id: projectIndex.id, slug: projectIndex.slug })
      .from(projectIndex)
      .where(
        and(
          eq(projectIndex.organizationId, project.organizationId),
          inArray(projectIndex.slug, slugs)
        )
      )
      .pipe(Effect.orDie)
    const slugById = new Map(projectRows.map((row) => [row.id, row.slug]))
    const inProjects = projectRows.map((row) =>
      and(
        eq(ticketIndex.projectId, row.id),
        inArray(
          ticketIndex.ticketId,
          targets
            .filter((target) => target.projectSlug === row.slug)
            .map((target) => target.ticketId)
        )
      )
    )
    const rows = yield* db
      .select({
        projectId: ticketIndex.projectId,
        ticketId: ticketIndex.ticketId,
        movedFrom: ticketIndex.movedFrom
      })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.organizationId, project.organizationId),
          or(...inProjects, arrayOverlaps(ticketIndex.movedFrom, keys))
        )
      )
      .pipe(Effect.orDie)
    const known = new Set(
      rows.flatMap((row) => {
        const slug = slugById.get(row.projectId)
        return [
          ...(slug === undefined ? [] : [formatMovedFrom(slug, row.ticketId)]),
          ...row.movedFrom
        ]
      })
    )
    return new Set(
      targets
        .filter((target) => known.has(keyOf(target)))
        .map((target) => target.mentionId)
    )
  })

  const movedTo = Effect.fn("TicketIndex.movedTo")(function* (
    project: TicketProject,
    ticketId: string
  ) {
    const rows = yield* db
      .select({
        projectSlug: projectIndex.slug,
        ticketId: ticketIndex.ticketId
      })
      .from(ticketIndex)
      .innerJoin(projectIndex, eq(projectIndex.id, ticketIndex.projectId))
      .where(
        and(
          eq(ticketIndex.organizationId, project.organizationId),
          arrayContains(ticketIndex.movedFrom, [
            formatMovedFrom(project.slug, ticketId)
          ]),
          publishedProject()
        )
      )
      .limit(1)
      .pipe(Effect.orDie)
    return rows[0] ?? null
  })

  const projectKeys = Effect.fn("TicketIndex.projectKeys")(function* (
    project: TicketProject
  ) {
    const rows = yield* db
      .select({ key: projectKey.key, current: projectKey.current })
      .from(projectKey)
      .where(eq(projectKey.projectId, project.projectId))
      .pipe(Effect.orDie)
    return {
      current: rows.find((row) => row.current)?.key ?? "",
      former: rows.filter((row) => !row.current).map((row) => row.key)
    }
  })

  const syncFormerKeys = Effect.fn("TicketIndex.syncFormerKeys")(function* (
    project: TicketProject,
    formerKeys: ReadonlyArray<string>
  ) {
    return yield* db
      .transaction((tx) =>
        Effect.gen(function* () {
          yield* tx
            .delete(projectKey)
            .where(
              and(
                eq(projectKey.projectId, project.projectId),
                eq(projectKey.current, false),
                formerKeys.length === 0
                  ? undefined
                  : notInArray(projectKey.key, [...formerKeys])
              )
            )
          if (formerKeys.length === 0) return []
          yield* tx
            .insert(projectKey)
            .values(
              formerKeys.map((key) => ({
                organizationId: project.organizationId,
                key,
                projectId: project.projectId,
                current: false
              }))
            )
            .onConflictDoNothing()
          const taken = yield* tx
            .select({ key: projectKey.key })
            .from(projectKey)
            .where(
              and(
                eq(projectKey.organizationId, project.organizationId),
                inArray(projectKey.key, [...formerKeys]),
                ne(projectKey.projectId, project.projectId)
              )
            )
          return taken.map((row) => row.key)
        })
      )
      .pipe(Effect.orDie)
  })

  const reserveTicketNumber = Effect.fn("TicketIndex.reserveTicketNumber")(
    function* (project: TicketProject) {
      return yield* db
        .update(projectIndex)
        .set({
          nextTicketNumber: drizzleSql`${projectIndex.nextTicketNumber} + 1`
        })
        .where(eq(projectIndex.id, project.projectId))
        .returning({ value: projectIndex.nextTicketNumber })
        .pipe(
          Effect.flatMap((rows) => {
            const value = rows[0]?.value
            if (value === undefined) {
              return Effect.die(
                new Error(`project not found: ${project.projectId}`)
              )
            }
            return Effect.succeed(value - 1)
          }),
          Effect.orDie
        )
    }
  )

  const tagUsageCounts = Effect.fn("TicketIndex.tagUsageCounts")(function* (
    project: TicketProject
  ) {
    const tag = drizzleSql<string>`unnest(${ticketIndex.tags})`
    return yield* db
      .select({ tag: tag.as("tag"), count: drizzleCount() })
      .from(ticketIndex)
      .where(eq(ticketIndex.projectId, project.projectId))
      .groupBy(drizzleSql`1`)
      .pipe(
        Effect.map((rows) => {
          const counts: Record<string, number> = {}
          for (const row of rows) counts[row.tag] = row.count
          return counts
        }),
        Effect.orDie
      )
  })

  const findTicketIdsByTag = Effect.fn("TicketIndex.findTicketIdsByTag")(
    function* (project: TicketProject, tag: string) {
      return yield* db
        .select({ ticketId: ticketIndex.ticketId })
        .from(ticketIndex)
        .where(
          and(
            eq(ticketIndex.projectId, project.projectId),
            arrayContains(ticketIndex.tags, [tag])
          )
        )
        .pipe(
          Effect.map((rows) => rows.map((row) => row.ticketId)),
          Effect.orDie
        )
    }
  )

  const findTicketIdsByStatus = Effect.fn("TicketIndex.findTicketIdsByStatus")(
    function* (project: TicketProject, status: string) {
      return yield* db
        .select({ ticketId: ticketIndex.ticketId })
        .from(ticketIndex)
        .where(
          and(
            eq(ticketIndex.projectId, project.projectId),
            eq(ticketIndex.status, status)
          )
        )
        .pipe(
          Effect.map((rows) => rows.map((r) => r.ticketId)),
          Effect.orDie
        )
    }
  )

  const syncTicketBranches = (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) =>
    Effect.gen(function* () {
      const rows = ticketBranchRowsFor(project, document)
      const ticket = and(
        eq(ticketBranch.projectId, project.projectId),
        eq(ticketBranch.ticketId, document.id)
      )
      yield* db.delete(ticketBranch).where(
        rows.length === 0
          ? ticket
          : and(
              ticket,
              notInArray(
                ticketBranch.branch,
                rows.map((row) => row.branch)
              )
            )
      )
      if (rows.length === 0) return
      yield* db
        .insert(ticketBranch)
        .values([...rows])
        .onConflictDoUpdate({
          target: [
            ticketBranch.projectId,
            ticketBranch.ticketId,
            ticketBranch.branch
          ],
          set: {
            position: drizzleSql`excluded.position`,
            base: drizzleSql`excluded.base`,
            pr: drizzleSql`excluded.pr`,
            prState: drizzleSql`excluded.pr_state`,
            prDraft: drizzleSql`excluded.pr_draft`,
            landed: drizzleSql`excluded.landed`
          },
          setWhere: drizzleSql`(${ticketBranch.position}, ${ticketBranch.base}, ${ticketBranch.pr}, ${ticketBranch.prState}, ${ticketBranch.prDraft}, ${ticketBranch.landed}) is distinct from (excluded.position, excluded.base, excluded.pr, excluded.pr_state, excluded.pr_draft, excluded.landed)`
        })
    })

  const syncTicketRelations = (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) =>
    Effect.gen(function* () {
      const rows = ticketRelationRowsFor(project, document)
      const ticket = and(
        eq(ticketRelationIndex.projectId, project.projectId),
        eq(ticketRelationIndex.fromTicketId, document.id)
      )
      yield* db.delete(ticketRelationIndex).where(
        rows.length === 0
          ? ticket
          : and(
              ticket,
              drizzleSql`(${ticketRelationIndex.toTicketId}, ${ticketRelationIndex.kind}) not in (${drizzleSql.join(
                rows.map((row) => drizzleSql`(${row.toTicketId}, ${row.kind})`),
                drizzleSql`, `
              )})`
            )
      )
      if (rows.length === 0) return
      yield* db
        .insert(ticketRelationIndex)
        .values([...rows])
        .onConflictDoNothing()
    })

  const publishing =
    (project: TicketProject, ticketId: string) =>
    <E, R>(write: Effect.Effect<unknown, E, R>) =>
      write.pipe(
        Effect.asVoid,
        Effect.retry({
          schedule: Schedule.exponential(TICKET_INDEX_PUBLISH_RETRY_BASE).pipe(
            Schedule.upTo({ duration: TICKET_INDEX_PUBLISH_RETRY_BUDGET })
          )
        }),
        Effect.catchCause((cause) =>
          Effect.logError(
            "ticket index publication failed; queued for reconcile",
            cause
          ).pipe(
            Effect.annotateLogs({
              module: "TicketIndex",
              orgSlug: project.orgSlug,
              slug: project.slug,
              projectId: project.projectId,
              ticketId
            }),
            Effect.andThen(repairs.markUnpublished(project))
          )
        )
      )

  const upsertTicket = Effect.fn("TicketIndex.upsertTicket")(function* (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* db
            .insert(ticketIndex)
            .values(ticketIndexRowFor(project, document))
            .onConflictDoUpdate({
              target: [ticketIndex.projectId, ticketIndex.ticketId],
              set: ticketIndexRowFor(project, document)
            })
          yield* syncTicketBranches(project, document)
          yield* syncTicketRelations(project, document)
        })
      )
      .pipe(publishing(project, document.id))
  })

  const deleteTicket = Effect.fn("TicketIndex.deleteTicket")(function* (
    project: TicketProject,
    ticketId: string
  ) {
    return yield* db
      .delete(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          eq(ticketIndex.ticketId, ticketId)
        )
      )
      .pipe(publishing(project, ticketId))
  })

  const relationsOfMany = Effect.fn("TicketIndex.relationsOfMany")(function* (
    project: TicketProject,
    ticketIds: ReadonlyArray<string>
  ) {
    if (ticketIds.length === 0) return new Map<string, TicketRelations>()
    const source = alias(ticketIndex, "relation_source")
    const target = alias(ticketIndex, "relation_target")
    const rows = yield* db
      .select({
        kind: ticketRelationIndex.kind,
        from: ticketRelationIndex.fromTicketId,
        fromTitle: source.title,
        fromStatus: source.status,
        fromArchivedAt: source.archivedAt,
        to: ticketRelationIndex.toTicketId,
        toTitle: target.title,
        toStatus: target.status,
        toArchivedAt: target.archivedAt
      })
      .from(ticketRelationIndex)
      .innerJoin(
        source,
        and(
          eq(source.projectId, ticketRelationIndex.projectId),
          eq(source.ticketId, ticketRelationIndex.fromTicketId)
        )
      )
      .leftJoin(
        target,
        and(
          eq(target.projectId, ticketRelationIndex.projectId),
          eq(target.ticketId, ticketRelationIndex.toTicketId)
        )
      )
      .where(
        and(
          eq(ticketRelationIndex.projectId, project.projectId),
          or(
            inArray(ticketRelationIndex.fromTicketId, [...ticketIds]),
            inArray(ticketRelationIndex.toTicketId, [...ticketIds])
          )
        )
      )
      .pipe(Effect.orDie)
    const requested = new Set(ticketIds)
    const byTicket = new Map<string, Array<RelationRow>>()
    const add = (ticketId: string, row: RelationRow) =>
      byTicket.set(ticketId, [...(byTicket.get(ticketId) ?? []), row])
    for (const row of rows) {
      if (
        requested.has(row.from) &&
        row.toTitle !== null &&
        row.toStatus !== null
      )
        add(row.from, {
          direction: "out",
          kind: row.kind,
          other: {
            id: makeTicketId(row.to),
            title: row.toTitle,
            status: TicketStatus.make(row.toStatus),
            archivedAt: row.toArchivedAt
          }
        })
      if (requested.has(row.to) && row.to !== row.from)
        add(row.to, {
          direction: "in",
          kind: row.kind,
          other: {
            id: makeTicketId(row.from),
            title: row.fromTitle,
            status: TicketStatus.make(row.fromStatus),
            archivedAt: row.fromArchivedAt
          }
        })
    }
    return new Map(
      [...requested].map(
        (ticketId) =>
          [ticketId, relationsFromRows(byTicket.get(ticketId) ?? [])] as const
      )
    )
  })

  const relationsOf = Effect.fn("TicketIndex.relationsOf")(function* (
    project: TicketProject,
    ticketId: string
  ) {
    const relations = yield* relationsOfMany(project, [ticketId])
    return relations.get(ticketId) ?? relationsFromRows([])
  })

  const relationEdges = Effect.fn("TicketIndex.relationEdges")(function* (
    project: TicketProject
  ) {
    const rows = yield* db
      .select({
        from: ticketRelationIndex.fromTicketId,
        to: ticketRelationIndex.toTicketId,
        kind: ticketRelationIndex.kind
      })
      .from(ticketRelationIndex)
      .where(eq(ticketRelationIndex.projectId, project.projectId))
      .pipe(Effect.orDie)
    return rows.map((row) => ({
      from: makeTicketId(row.from),
      to: makeTicketId(row.to),
      kind: row.kind
    }))
  })

  return TicketIndex.of({
    relationsOf,
    relationsOfMany,
    relationEdges,
    projectFor,
    projectsFor,
    assignedTo,
    countAssignedByStatus,
    assignedPerProject,
    touchedBy,
    list,
    detailMeta,
    gitEntries,
    titles,
    archivedIds,
    query,
    querySections,
    sequence,
    orderKeyFor,
    topRank,
    rankGap,
    count,
    listIds,
    sprintTickets,
    existingIds,
    mentionableIds,
    movedTo,
    reserveTicketNumber,
    projectKeys,
    syncFormerKeys,
    tagUsageCounts,
    findTicketIdsByTag,
    findTicketIdsByStatus,
    upsertTicket,
    deleteTicket
  })
})

export const layer = Layer.effect(TicketIndex, make)
