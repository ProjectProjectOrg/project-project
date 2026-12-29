import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  organization,
  projectIndex,
  projectKey,
  projectStatus,
  ticketIndex,
  ticketRelationIndex
} from "@pp/db/schema"
import {
  type ChecksStatus,
  type DueDate,
  Estimate,
  GroupId,
  LEGACY_NO_TYPE,
  NotFound,
  type ProjectKeys,
  type PullRequestState,
  TagName,
  type TicketCountQuery,
  type TicketFlag,
  TicketId,
  TicketLinks,
  type TicketListQuery,
  type TicketPageQuery,
  type TicketParent,
  type TicketPriority,
  TicketRank,
  type TicketRelations,
  type TicketSequenceEntry,
  type TicketSort,
  TicketStatus,
  type TicketTitle,
  TypeKey,
  formatMovedFrom,
  parseTicketMentionId
} from "@pp/shared"
import {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  count as drizzleCount,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql as drizzleSql
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SqlClient from "effect/sql/SqlClient"

import {
  baseEntryColumns,
  decodeTypeKey,
  estimateFromIndex,
  decodeTicketId,
  toGitEntry
} from "./indexRows"
import {
  type NestWithin,
  membersCondition,
  pageNestKeyFn,
  pageNestWithin,
  sectionExpression,
  sectionNestKeyFn,
  sortValueText,
  ticketCursorCondition,
  ticketIdsCondition,
  ticketSortExpression,
  toOrderKey,
  ticketWhereConditions,
  sectionConditions,
  attachableConditions
} from "./indexSql"
import * as TicketIndexEntries from "./TicketIndexEntries"
import type { TicketProject } from "./ticketProject"
import {
  type RelationEdge,
  type RelationRow,
  relationsFromRows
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

export type MovedTicketRow = Readonly<{
  projectSlug: string
  ticketId: string
}>

export type TicketIndexMatch = TicketProject &
  Readonly<{
    ticketId: string
    branch: string
  }>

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
>()("@pp/core/tickets/TicketIndex") {}

const makeGroupId = Schema.decodeUnknownSync(GroupId)

const make = Effect.gen(function* () {
  const db = yield* Db
  const sql = yield* SqlClient.SqlClient
  const { hydrate } = yield* TicketIndexEntries.TicketIndexEntries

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
        total: c.total,
        done: c.done
      })
    }
    const result = new Map<string, TicketDetailMeta>()
    for (const row of ticketRows) {
      const counts = childCounts.get(row.ticket_id)
      result.set(row.ticket_id, {
        id: decodeTicketId(row.ticket_id),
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
    return yield* hydrate(rows)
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
      id: decodeTicketId(row.ticketId),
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
    const entries = yield* hydrate(rows, nestKeyFn)
    return rows.map(({ sortValue, ticketId }, index) => {
      const value = sortValueText(sortValue)
      return {
        entry: entries[index],
        sortValue: value,
        orderKey: toOrderKey(value, ticketId)
      }
    })
  })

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
      !Predicate.isString(sections) &&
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
      const hydrated = yield* hydrate(rows, sectionNestKeyFn(sections))
      const byId = new Map(
        rows.map((row, index) => [
          row.ticketId,
          { entry: hydrated[index], sortValue: row.sortValue }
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
          rows.map((row) => ({ id: decodeTicketId(row.id), title: row.title }))
        ),
        Effect.orDie
      )
  })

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
                    id: decodeTicketId(row.ticketId),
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
          targets.flatMap((target) =>
            target.projectSlug === row.slug ? [target.ticketId] : []
          )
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
      targets.flatMap((target) =>
        known.has(keyOf(target)) ? [target.mentionId] : []
      )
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
            id: decodeTicketId(row.to),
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
            id: decodeTicketId(row.from),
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
      from: decodeTicketId(row.from),
      to: decodeTicketId(row.to),
      kind: row.kind
    }))
  })

  return TicketIndex.of({
    relationsOf,
    relationsOfMany,
    relationEdges,
    projectFor,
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
    sprintTickets,
    existingIds,
    mentionableIds,
    movedTo,
    reserveTicketNumber,
    projectKeys,
    syncFormerKeys,
    tagUsageCounts,
    findTicketIdsByTag,
    findTicketIdsByStatus
  })
})

export const layer = Layer.effect(TicketIndex, make)
