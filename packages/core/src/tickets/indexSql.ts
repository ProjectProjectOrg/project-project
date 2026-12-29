import {
  projectIndex,
  projectStatus,
  ticketIndex,
  ticketRelationIndex,
  userSettings
} from "@pp/db/schema"
import {
  type DueFilterValue,
  EPIC_SECTION_NONE,
  EPIC_TYPE,
  ESTIMATE_SIZES,
  type EstimateFilterValue,
  LEGACY_NO_TYPE,
  NO_TYPE_FILTER,
  type ParentFilter,
  type TicketFilter,
  type TicketListQuery,
  type TicketSection,
  type TicketSort,
  type TypeFilter,
  agentAssigneeIds,
  foldForSearch,
  noDueSortValue,
  tryDecodeCursor
} from "@pp/shared"
import {
  type SQL,
  and,
  arrayOverlaps,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql as drizzleSql
} from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"

import type {
  TicketIndexAttachable,
  TicketIndexMembers,
  TicketIndexSectionsOptions
} from "./TicketIndex"
import type { TicketProject } from "./ticketProject"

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

export const viewerToday = (viewerId: string) =>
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
  throw new Error("unsupported due filter")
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

export const sortValueText = (sortValue: string | Date) =>
  sortValue instanceof Date ? sortValue.toISOString() : sortValue

export const toOrderKey = (sortValue: string, ticketId: string) =>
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

const columnOf = (table: SQL, column: AnyPgColumn) =>
  drizzleSql`${table}.${drizzleSql.identifier(column.name)}`

export const parentRow = drizzleSql`${ticketIndex}`
const childRow = drizzleSql`${drizzleSql.identifier("child_tickets")}`

const isChildRow = drizzleSql`${columnOf(childRow, ticketIndex.projectId)} = ${columnOf(parentRow, ticketIndex.projectId)}
  and ${columnOf(childRow, ticketIndex.parent)} = ${columnOf(parentRow, ticketIndex.ticketId)}`

export const finishedStatus = (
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

type NestKeySource = Readonly<{
  ticketId: string
  status: string
  sprintId: string | null
}>

export type NestKeyFn = (row: NestKeySource) => string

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

export const pageNestKeyFn = (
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

export const sectionNestKeyFn = (
  sections: TicketIndexSectionsOptions["sections"]
) => {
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

export const attachableConditions = (
  attachable: TicketIndexAttachable | undefined
) =>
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

const escapeLike = (value: string) =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")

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

export const ticketIdsCondition = (ticketIds: ReadonlyArray<string>) =>
  drizzleSql`${ticketIndex.ticketId} = any(${drizzleSql.param([...ticketIds])}::text[])`

export const membersCondition = (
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

export const sectionConditions = (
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

export type NestWithin = (row: SQL) => SQL

const nestKey = (within: NestWithin, row: SQL) =>
  drizzleSql`coalesce((${within(row)})::text, '')`

export const pageNestWithin = (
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

export const sectionExpression = (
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

export const ticketWhereConditions = (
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

export const searchCondition = (q: string | undefined) => {
  const needle = q?.trim()
  if (!needle) return undefined
  const text = escapeLike(foldForSearch(needle))
  const ticketId = drizzleSql`lower(${ticketIndex.ticketId})`
  return or(
    drizzleSql`replace(lower(${ticketIndex.title}), 'ς', 'σ') like ${`%${text}%`}`,
    drizzleSql`${ticketId} like ${`${text}%`}`,
    drizzleSql`${ticketId} like ${`%-${text}%`}`
  )
}
