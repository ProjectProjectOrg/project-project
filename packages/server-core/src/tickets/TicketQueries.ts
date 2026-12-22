import { TicketPolicy } from "@pp/access/policies"
import { Db } from "@pp/db"
import {
  CHILD_TICKET_SORT,
  DEFAULT_TICKET_SORT,
  EPIC_SECTION_NONE,
  type EpicSectionKey,
  estimationUnit,
  type Forbidden,
  type GroupIdFilter,
  backlogSprintSections,
  MY_TICKETS_DONE_WINDOW_DAYS,
  MY_TICKETS_PAGE_SIZE,
  MY_TICKETS_PER_PROJECT,
  type MyTicketsQuery,
  type MyTicketsSearchQuery,
  NotFound,
  MovedTicketLocation,
  type CurrentUser,
  OrgScope,
  type OrgTicketPage,
  type OrgTicketRow,
  paginateSorted,
  ProjectScope,
  type ProjectTicketsPreview,
  RECENT_TICKETS_LIMIT,
  RecentTicketActivity,
  type RecentTicketRow,
  sprintSectionKey,
  summarizeEstimates,
  type Ticket,
  type TicketCountQuery,
  type TicketCounts,
  type TicketDetail,
  type TicketEpicSection,
  type TicketParent,
  type TicketEpicSections,
  type TicketId,
  TICKET_LIST_LIMIT,
  type TicketListPage,
  type TicketListQuery,
  type TicketPageQuery,
  type TicketSearchQuery,
  type TicketTextHit,
  type TicketTextSearchQuery,
  type TicketTitle,
  TicketListSource,
  type TicketSequence,
  type TicketSections,
  type TicketSort,
  type TicketSprintSections,
  TicketStatus,
  StoredTicketType,
  type UserSummary,
  UserId,
  EPIC_TYPE,
  isEpic
} from "@pp/shared"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import * as Access from "../access/Access"
import { presentActor, storedActorUserId } from "../activity/actorRow"
import type * as GroupDocs from "../groups/GroupDocs"
import * as Groups from "../groups/Groups"
import * as Library from "../library/Library"
import { parseMarkdownFile } from "../markdown/fileContent"
import type * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import { githubIntegrationsByProject } from "../projects/ProjectDetails"
import * as ProjectDocs from "../projects/ProjectDocs"
import { readProjectDocument } from "../projects/readProjectDocument"
import * as Users from "../users/Users"
import { compareByRank } from "./ranks"
import * as TicketDocs from "./TicketDocs"
import * as TicketIndex from "./TicketIndex"
import {
  documentToDetail,
  visibleDueHistory,
  type GitView,
  indexEntryToTicket,
  parentOfEntry,
  requirePolicy,
  type TicketReadError
} from "./ticketPresentation"
import {
  matchTicketText,
  rawTextFilter,
  searchWords,
  tryParseTicketTextFast,
  type TicketTextMatch
} from "./ticketTextSearch"
import * as TicketView from "./TicketView"

const makeUserId = Schema.decodeUnknownSync(UserId)
const EPIC_SECTION_SORT: TicketSort = { key: "title", dir: "asc" }
const EPIC_SECTIONS_LIMIT = 200

type RecentCandidate = Readonly<{
  at: Date
  activity: RecentTicketActivity
}>

const touchedEventCandidate = (
  event: TicketIndex.TicketIndexTouchedEvent | null,
  users: ReadonlyMap<string, UserSummary>
) => {
  if (event === null) return null
  const actor = presentActor(event.actor, users)
  if (event.change.kind === "status_changed") {
    return actor === null
      ? null
      : ({
          at: event.occurredAt,
          activity: RecentTicketActivity.cases.status_changed.make({
            actor,
            at: event.occurredAt,
            from: event.change.from,
            to: event.change.to
          })
        } satisfies RecentCandidate)
  }
  return {
    at: event.occurredAt,
    activity:
      actor === null
        ? RecentTicketActivity.cases.assigned.make({ at: event.occurredAt })
        : RecentTicketActivity.cases.assigned.make({
            actor,
            at: event.occurredAt
          })
  } satisfies RecentCandidate
}

export function recentActivityOf(
  entry: Pick<
    TicketIndex.TicketIndexTouchedEntry,
    "lastCommentAt" | "assignedEvent" | "statusEvent"
  > &
    Readonly<{
      entry: Pick<TicketIndex.TicketIndexEntry, "createdBy" | "createdAt">
    }>,
  viewerId: UserId,
  users: ReadonlyMap<string, UserSummary>
) {
  const candidates: ReadonlyArray<RecentCandidate | null> = [
    touchedEventCandidate(entry.statusEvent, users),
    touchedEventCandidate(entry.assignedEvent, users),
    entry.lastCommentAt === null
      ? null
      : {
          at: entry.lastCommentAt,
          activity: RecentTicketActivity.cases.commented.make({
            at: entry.lastCommentAt
          })
        },
    entry.entry.createdBy === viewerId
      ? {
          at: entry.entry.createdAt,
          activity: RecentTicketActivity.cases.created.make({
            at: entry.entry.createdAt
          })
        }
      : null
  ]
  const latest = candidates.reduce<RecentCandidate | null>(
    (best, candidate) =>
      candidate !== null && (best === null || candidate.at > best.at)
        ? candidate
        : best,
    null
  )
  return latest?.activity ?? RecentTicketActivity.cases.assigned.make({})
}

const touchedActorIds = (
  entries: ReadonlyArray<TicketIndex.TicketIndexTouchedEntry>
) => [
  ...new Set(
    entries.flatMap(({ assignedEvent, statusEvent }) =>
      [assignedEvent, statusEvent].flatMap((event) => {
        const id = event === null ? null : storedActorUserId(event.actor)
        return id === null ? [] : [id]
      })
    )
  )
]

const DUE_FIRST: TicketSort = { key: "due", dir: "asc" }
const RECENTLY_UPDATED_FIRST: TicketSort = { key: "updated", dir: "desc" }

function ticketPage(
  entries: ReadonlyArray<TicketIndex.TicketIndexQueryEntry>,
  query: TicketListQuery,
  view: GitView,
  limit: number
) {
  const page = paginateSorted(entries, {
    cursor: undefined,
    limit,
    sortKey: (row) => row.sortValue,
    id: (row) => row.entry.id,
    dir: query.sort.dir
  })
  return {
    items: page.items.map(({ entry, orderKey }) => ({
      ticket: indexEntryToTicket(entry, view),
      orderKey
    })),
    nextCursor: page.nextCursor
  }
}

export class TicketQueries extends Context.Service<
  TicketQueries,
  Readonly<{
    mine: (
      query: MyTicketsQuery
    ) => Effect.Effect<OrgTicketPage, never, OrgScope>
    mineByProject: (
      query: MyTicketsSearchQuery
    ) => Effect.Effect<ReadonlyArray<ProjectTicketsPreview>, never, OrgScope>
    recent: () => Effect.Effect<ReadonlyArray<RecentTicketRow>, never, OrgScope>
    sections: (
      query: TicketListQuery
    ) => Effect.Effect<
      TicketSections,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    sprintSections: (
      query: TicketListQuery
    ) => Effect.Effect<
      TicketSprintSections,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    epicSections: (
      query: TicketListQuery
    ) => Effect.Effect<
      TicketEpicSections,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    parentSections: (
      query: TicketListQuery
    ) => Effect.Effect<
      TicketEpicSections,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    sequence: (
      ticketId: string,
      source: TicketListSource | undefined
    ) => Effect.Effect<
      TicketSequence | null,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    list: (
      query: TicketPageQuery,
      limit?: number
    ) => Effect.Effect<
      TicketListPage,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    count: (
      query: TicketCountQuery
    ) => Effect.Effect<
      TicketCounts,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    search: (
      options: TicketSearchQuery
    ) => Effect.Effect<
      ReadonlyArray<Ticket>,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    titles: () => Effect.Effect<ReadonlyArray<TicketTitle>, never, ProjectScope>
    textSearch: (
      options: TicketTextSearchQuery
    ) => Effect.Effect<
      ReadonlyArray<TicketTextHit>,
      Markdown.MarkdownError,
      ProjectScope
    >
    listInGroup: (
      groupId: string
    ) => Effect.Effect<
      ReadonlyArray<Ticket>,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    tagUsageCounts: () => Effect.Effect<
      Readonly<Record<string, number>>,
      never,
      ProjectScope
    >
    get: (
      id: string
    ) => Effect.Effect<TicketDetail, TicketReadError, ProjectScope>
    prepareContent: (ids: ReadonlyArray<TicketId>) => Effect.Effect<
      Readonly<{
        read: TicketView.TicketDocumentReader
        detail: (id: string) => Effect.Effect<TicketDetail, TicketReadError>
        children: (
          id: TicketId
        ) => Effect.Effect<
          TicketListPage,
          Forbidden | NotFound | Markdown.MarkdownError
        >
        summary: (id: TicketId) => Effect.Effect<Ticket, NotFound>
      }>,
      never,
      ProjectScope
    >
    movedTo: (
      id: string
    ) => Effect.Effect<
      MovedTicketLocation,
      NotFound,
      ProjectScope | CurrentUser
    >
  }>
>()("@pp/server-core/tickets/TicketQueries") {}

const decodeMovedTicketLocation = Schema.decodeUnknownSync(MovedTicketLocation)

const decodeTextFrontmatter = Schema.decodeUnknownOption(
  Schema.Struct({
    title: Schema.String,
    status: TicketStatus,
    type: StoredTicketType,
    archivedAt: Schema.optional(Schema.NullOr(Schema.Unknown))
  })
)

const make = Effect.gen(function* () {
  const ticketIndex = yield* TicketIndex.TicketIndex
  const groups = yield* Groups.Groups
  const db = yield* Db
  const projectDocs = yield* ProjectDocs.ProjectDocs
  const finishedStatuses = yield* FinishedStatuses
  const library = yield* Library.Library
  const access = yield* Access.Access
  const users = yield* Users.Users
  const ticketDocs = yield* TicketDocs.TicketDocs
  const { gitViewOf, gitView, readTicket, withMissingAttachments } =
    yield* TicketView.TicketView

  const queryable = Effect.fnUntraced(function* (
    query: TicketCountQuery | TicketListQuery
  ) {
    yield* requirePolicy((scope) => TicketPolicy.canQuery(scope, query))
    const scope = yield* ProjectScope
    if (
      query.estimate?.length ||
      ("sort" in query && query.sort.key === "estimate")
    ) {
      yield* readProjectDocument({ db, docs: projectDocs, project: scope })
    }
    return scope
  })

  const openSprintIds = (documents: ReadonlyArray<GroupDocs.GroupDocument>) =>
    documents.flatMap((group) =>
      group.kind === "sprint" && group.completedAt === null ? [group.id] : []
    )

  const groupMembers = (
    documents: ReadonlyArray<GroupDocs.GroupDocument>,
    groupIds: ReadonlyArray<GroupIdFilter>
  ) => {
    const selected = documents.filter((group) => groupIds.includes(group.id))
    return {
      sprints: selected.flatMap((group) =>
        group.kind === "sprint" ? [group.id] : []
      ),
      tickets: selected.flatMap((group) =>
        group.kind === "sprint" ? [] : group.tickets
      ),
      outsideSprints: groupIds.includes("ungrouped")
        ? openSprintIds(documents)
        : null
    }
  }

  const resolveGroupMembers = (
    groupIds: ReadonlyArray<GroupIdFilter> | undefined
  ) =>
    groupIds === undefined || groupIds.length === 0
      ? Effect.succeed(undefined)
      : Effect.map(groups.documents(), (documents) =>
          groupMembers(documents, groupIds)
        )

  const list = Effect.fn("TicketQueries.list")(function* (
    query: TicketPageQuery,
    limit?: number
  ) {
    const scope = yield* queryable(query)
    const { userId } = scope
    const [members, sectionMembers] = yield* Effect.all(
      [resolveGroupMembers(query.groupId), resolveSectionMembers(query)],
      { concurrency: 2 }
    )
    const pageLimit = limit ?? TICKET_LIST_LIMIT
    const [queryEntries, view] = yield* Effect.all(
      [
        ticketIndex.query(scope, query, {
          viewerId: userId,
          members,
          sectionMembers,
          limit: pageLimit + 1
        }),
        gitView
      ],
      { concurrency: 2 }
    )
    return ticketPage(queryEntries, query, view, pageLimit)
  })

  const readableProjects = Effect.gen(function* () {
    const scopes = (yield* access.projectsInOrg()).filter((scope) =>
      scope.permissions.can({ ticket: ["read"] })
    )
    return {
      projects: scopes,
      scopeOf: new Map(scopes.map((scope) => [scope.projectId, scope]))
    }
  })

  const hiddenGit: GitView = { integrations: [], visible: false }

  const gitViewsFor = Effect.fnUntraced(function* (
    scopes: ReadonlyArray<ProjectScope["Service"]>
  ) {
    const visible = new Set(
      scopes.flatMap((scope) =>
        scope.permissions.can({ github: ["read"] }) ? [scope.projectId] : []
      )
    )
    const integrations = yield* githubIntegrationsByProject(db, [...visible])
    return new Map(
      scopes.map(
        ({ projectId }) =>
          [
            projectId,
            visible.has(projectId)
              ? ({
                  integrations: integrations.get(projectId) ?? [],
                  visible: true
                } satisfies GitView)
              : hiddenGit
          ] as const
      )
    )
  })

  const assignedScope = (userId: string, query: MyTicketsSearchQuery) =>
    Effect.map(DateTime.now, (now) => ({
      viewerId: userId,
      doneAfter:
        query.finished === "include"
          ? DateTime.toDate(
              DateTime.subtract(now, { days: MY_TICKETS_DONE_WINDOW_DAYS })
            )
          : null,
      q: query.q,
      due: query.due
    }))

  const mine = Effect.fn("TicketQueries.mine")(function* (
    query: MyTicketsQuery
  ) {
    const { userId } = yield* OrgScope
    const { projects: visible } = yield* readableProjects
    const scope = yield* assignedScope(userId, query)
    const sort = query.due === "soon" ? DUE_FIRST : RECENTLY_UPDATED_FIRST
    const [entries, counts, views] = yield* Effect.all(
      [
        ticketIndex.assignedTo(visible, {
          ...scope,
          sort,
          cursor: query.cursor,
          limit: MY_TICKETS_PAGE_SIZE + 1
        }),
        ticketIndex.countAssignedByStatus(visible, scope),
        gitViewsFor(visible)
      ],
      { concurrency: "unbounded" }
    )
    const page = paginateSorted(entries, {
      cursor: undefined,
      limit: MY_TICKETS_PAGE_SIZE,
      sortKey: (row) => row.sortValue,
      id: (row) => row.entry.id,
      dir: sort.dir
    })
    const items = page.items.map(
      ({ project, entry }) =>
        ({
          projectSlug: project.slug,
          ticket: indexEntryToTicket(
            entry,
            views.get(project.projectId) ?? hiddenGit
          )
        }) satisfies OrgTicketRow
    )
    return {
      items,
      nextCursor: page.nextCursor,
      total: counts.reduce((sum, { count }) => sum + count, 0),
      statusCounts: counts.map(({ project, status, count }) => ({
        projectSlug: project.slug,
        status,
        count
      }))
    } satisfies OrgTicketPage
  })

  const mineByProject = Effect.fn("TicketQueries.mineByProject")(function* (
    query: MyTicketsSearchQuery
  ) {
    const { userId } = yield* OrgScope
    const { projects: visible, scopeOf } = yield* readableProjects
    const scope = yield* assignedScope(userId, query)
    const previews = yield* ticketIndex.assignedPerProject(visible, {
      ...scope,
      perProject: MY_TICKETS_PER_PROJECT
    })
    const views = yield* gitViewsFor(
      previews.flatMap(({ project }) => {
        const found = scopeOf.get(project.projectId)
        return found ? [found] : []
      })
    )
    return previews.map(({ project, total, entries }) => ({
      projectSlug: project.slug,
      total,
      tickets: entries.map((entry) =>
        indexEntryToTicket(entry, views.get(project.projectId) ?? hiddenGit)
      )
    }))
  })

  const recent = Effect.fn("TicketQueries.recent")(function* () {
    const { userId } = yield* OrgScope
    const { projects: visible, scopeOf } = yield* readableProjects
    const [entries, views] = yield* Effect.all(
      [
        ticketIndex.touchedBy(visible, {
          viewerId: userId,
          gitProjectIds: [...scopeOf.values()]
            .filter((scope) => scope.permissions.can({ github: ["read"] }))
            .map((scope) => scope.projectId),
          limit: RECENT_TICKETS_LIMIT
        }),
        gitViewsFor(visible)
      ],
      { concurrency: "unbounded" }
    )
    const actors = yield* users.findManyByIds(touchedActorIds(entries))
    const actorsById = new Map(actors.map((actor) => [actor.id, actor]))
    const viewerId = makeUserId(userId)
    return entries.map((entry) => ({
      projectSlug: entry.project.slug,
      ticket: indexEntryToTicket(
        entry.entry,
        views.get(entry.project.projectId) ?? hiddenGit
      ),
      activity: recentActivityOf(entry, viewerId, actorsById)
    }))
  })

  const listInGroup = Effect.fn("TicketQueries.listInGroup")(function* (
    groupId: string
  ) {
    const scope = yield* ProjectScope
    const [group, view] = yield* Effect.all([groups.get(groupId), gitView], {
      concurrency: 2
    })
    const entries = yield* ticketIndex.list(scope, group.tickets)
    return entries
      .filter((entry) => entry.archivedAt === null)
      .toSorted(compareByRank)
      .map((entry) => indexEntryToTicket(entry, view))
  })

  const SEARCH_DEFAULT_LIMIT = 24
  const SEARCH_MAX_LIMIT = 100

  const search = Effect.fn("TicketQueries.search")(function* (
    options: TicketSearchQuery
  ) {
    const scope = yield* ProjectScope
    const { userId } = scope
    const [excludedTicketIds, attachParent, view] = yield* Effect.all(
      [
        options.excludeGroupId
          ? groups.get(options.excludeGroupId).pipe(
              Effect.catchTag("NotFound", () =>
                Effect.succeed({ tickets: [] })
              ),
              Effect.map(({ tickets }) => tickets)
            )
          : Effect.succeed(undefined),
        options.attachableTo === undefined
          ? Effect.succeed(undefined)
          : ticketIndex
              .list(scope, [options.attachableTo])
              .pipe(Effect.map((entries) => entries[0])),
        gitView
      ],
      { concurrency: "unbounded" }
    )
    const limit = Math.min(
      Math.max(1, options.limit ?? SEARCH_DEFAULT_LIMIT),
      SEARCH_MAX_LIMIT
    )
    const queryEntries = yield* ticketIndex.query(
      scope,
      { q: options.q, sort: DEFAULT_TICKET_SORT },
      {
        viewerId: userId,
        excludeTicketIds: excludedTicketIds,
        attachableTo:
          options.attachableTo === undefined
            ? undefined
            : {
                parent: options.attachableTo,
                leavesOnly: !isEpic(attachParent)
              },
        limit
      }
    )
    return queryEntries.map(({ entry }) => indexEntryToTicket(entry, view))
  })

  const titles = Effect.fn("TicketQueries.titles")(function* () {
    return yield* ticketIndex.titles(yield* ProjectScope)
  })

  const TEXT_SEARCH_DEFAULT_LIMIT = 20
  const ticketIdCollator = new Intl.Collator(undefined, { numeric: true })

  type RankedTextMatch = Readonly<
    TicketTitle & { match: TicketTextMatch; position: number }
  >

  const textSearch = Effect.fn("TicketQueries.textSearch")(function* (
    options: TicketTextSearchQuery
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    const words = searchWords(options.q)
    const [ids, archived] = yield* Effect.all(
      [ticketDocs.listIds(orgSlug, slug), ticketIndex.archivedIds(scope)],
      { concurrency: 2 }
    )
    const limit = options.limit ?? TEXT_SEARCH_DEFAULT_LIMIT
    const top: Array<RankedTextMatch> = []
    const skipped = new Set(archived)
    const positions = new Map(ids.map((id, position) => [id, position]))
    const mayMatch = rawTextFilter(words)
    const hits = yield* ticketDocs.scanRaw(
      orgSlug,
      slug,
      ids.filter((id) => !skipped.has(id)),
      (id, raw) => {
        if (!mayMatch(raw)) return null
        const fast = tryParseTicketTextFast(raw)
        if (fast !== null) {
          if (fast.archived) return null
          const match = matchTicketText(
            { title: fast.title, body: fast.body },
            words
          )
          if (match === null) return null
          const frontmatter = decodeTextFrontmatter({
            title: fast.title,
            status: fast.status,
            type: fast.type
          })
          if (Option.isNone(frontmatter)) return null
          const { title, status, type } = frontmatter.value
          return {
            id,
            title,
            status,
            type,
            match,
            position: positions.get(id) ?? 0
          }
        }
        const { data, content } = parseMarkdownFile(raw)
        const frontmatter = decodeTextFrontmatter(data)
        if (
          Option.isNone(frontmatter) ||
          frontmatter.value.archivedAt != null
        ) {
          return null
        }
        const { title, status, type } = frontmatter.value
        const match = matchTicketText({ title, body: content }, words)
        return match === null
          ? null
          : { id, title, status, type, match, position: positions.get(id) ?? 0 }
      }
    )
    for (const hit of hits) {
      let low = 0
      let high = top.length
      while (low < high) {
        const middle = (low + high) >>> 1
        const candidate = top[middle]
        const order =
          candidate.match.score - hit.match.score ||
          ticketIdCollator.compare(candidate.id, hit.id) ||
          hit.position - candidate.position
        if (order < 0) high = middle
        else low = middle + 1
      }
      if (low >= limit) continue
      top.splice(low, 0, hit)
      if (top.length > limit) top.pop()
    }
    const authorIds = top.flatMap(({ match }) =>
      match.where === "comment" && match.author.kind === "user"
        ? [match.author.userId]
        : []
    )
    const names = new Map<string, string>(
      (yield* users.findManyByIds(authorIds)).map((user) => [
        user.id,
        user.name
      ])
    )
    return top.flatMap<TicketTextHit>(({ id, title, status, type, match }) => {
      if (match.where === "title")
        return [{ id, title, status, type, match: { where: "title" } }]
      if (match.where === "description") {
        return [
          {
            id,
            title,
            status,
            type,
            match: { where: "description", snippet: match.snippet }
          }
        ]
      }
      const author =
        match.author.kind === "user"
          ? (names.get(match.author.userId) ?? "")
          : match.author.displayName
      return [
        {
          id,
          title,
          status,
          type,
          match: { where: "comment", author, snippet: match.snippet }
        }
      ]
    })
  })

  const tagUsageCounts = Effect.fn("TicketQueries.tagUsageCounts")(
    function* () {
      const scope = yield* ProjectScope
      return yield* ticketIndex.tagUsageCounts(scope)
    }
  )

  const count = Effect.fn("TicketQueries.count")(function* (
    query: TicketCountQuery
  ) {
    const scope = yield* queryable(query)
    const { userId } = scope
    const members = yield* resolveGroupMembers(query.groupId)
    const queryForCount: TicketCountQuery = {
      ...query,
      status: undefined
    }
    const counts = yield* ticketIndex.count(scope, queryForCount, {
      viewerId: userId,
      members
    })
    return {
      total: counts.total,
      byStatus: counts.byStatus
    }
  })

  const sections = Effect.fn("TicketQueries.sections")(function* (
    query: TicketListQuery
  ) {
    const scope = yield* queryable(query)
    const { userId } = scope
    const members = yield* resolveGroupMembers(query.groupId)
    const options = { viewerId: userId, members }
    const [bySection, view] = yield* Effect.all(
      [
        ticketIndex.querySections(
          scope,
          { ...query, cursor: undefined },
          { ...options, limit: TICKET_LIST_LIMIT + 1, sections: "status" }
        ),
        gitView
      ],
      { concurrency: 2 }
    )
    const byStatus: Record<string, number> = {}
    let total = 0
    for (const [status, section] of bySection) {
      byStatus[status] = section.counts.total
      total += section.counts.total
    }
    const counts = { total, byStatus }
    const pages = Object.keys(byStatus)
      .filter(
        (status) =>
          !query.status?.length ||
          query.status.some((requested) => requested === status)
      )
      .map(
        (status) =>
          [
            status,
            ticketPage(
              bySection.get(status)?.entries ?? [],
              query,
              view,
              TICKET_LIST_LIMIT
            )
          ] as const
      )
    return { counts, sections: Object.fromEntries(pages) }
  })

  const sprintSectionsIn = Effect.fnUntraced(function* (
    documents: ReadonlyArray<GroupDocs.GroupDocument>,
    query: Pick<TicketListQuery, "groupId">
  ) {
    const now = yield* DateTime.nowAsDate
    const sections = backlogSprintSections(
      documents.filter((group) => group.kind === "sprint"),
      query.groupId,
      now
    )
    const unscheduled = {
      sprints: [],
      tickets: [],
      outsideSprints: [
        ...new Set([
          ...openSprintIds(documents),
          ...sections.flatMap((sprint) => (sprint === null ? [] : [sprint.id]))
        ])
      ]
    }
    return sections.map(
      (sprint) =>
        (sprint === null
          ? { key: "ungrouped", members: unscheduled }
          : {
              key: sprint.id,
              members: {
                sprints: [sprint.id],
                tickets: [],
                outsideSprints: null
              }
            }) satisfies TicketIndex.TicketIndexSection & {
          key: GroupIdFilter
        }
    )
  })

  const sprintSectionMembers = (query: Pick<TicketListQuery, "groupId">) =>
    Effect.flatMap(groups.documents(), (documents) =>
      sprintSectionsIn(documents, query)
    )

  const resolveSectionMembers = Effect.fnUntraced(function* (
    query: TicketPageQuery
  ) {
    const keys = query.section?.groupId
    if (keys === undefined || keys.length === 0) return undefined
    const documents = yield* groups.documents()
    const sections = (yield* sprintSectionsIn(documents, query)).filter(
      ({ key }) => keys.includes(key)
    )
    if (sections.length < keys.length) return groupMembers(documents, keys)
    return {
      sprints: sections.flatMap(({ members }) => members.sprints),
      tickets: [],
      outsideSprints:
        sections.find(({ members }) => members.outsideSprints !== null)?.members
          .outsideSprints ?? null
    } satisfies TicketIndex.TicketIndexMembers
  })

  const sprintSections = Effect.fn("TicketQueries.sprintSections")(function* (
    query: TicketListQuery
  ) {
    yield* requirePolicy((scope) => TicketPolicy.canQuery(scope, query))
    const scope = yield* ProjectScope
    const { userId } = scope
    const [members, projectDocument, view] = yield* Effect.all(
      [
        sprintSectionMembers(query),
        readProjectDocument({ db, docs: projectDocs, project: scope }),
        gitView
      ],
      { concurrency: "unbounded" }
    )
    const unit = estimationUnit(projectDocument.estimation)
    const estimatedSprints =
      unit === null
        ? []
        : members.flatMap(({ key }) => (key === "ungrouped" ? [] : [key]))
    const [bySection, sprintTickets, phaseOf] = yield* Effect.all(
      [
        ticketIndex.querySections(
          scope,
          { ...query, groupId: undefined, cursor: undefined },
          {
            viewerId: userId,
            limit: TICKET_LIST_LIMIT + 1,
            sections: members
          }
        ),
        ticketIndex.sprintTickets(scope, estimatedSprints),
        unit === null
          ? Effect.succeed(null)
          : finishedStatuses.phasesForProject(scope.orgSlug, scope.slug)
      ],
      { concurrency: "unbounded" }
    )
    const estimatedBySprint = new Map<
      string,
      Array<TicketIndex.TicketIndexSprintTicket>
    >()
    for (const ticket of sprintTickets) {
      if (ticket.archived) continue
      const tickets = estimatedBySprint.get(ticket.sprintId) ?? []
      tickets.push(ticket)
      estimatedBySprint.set(ticket.sprintId, tickets)
    }
    const emptyCounts = { total: 0, byStatus: {} as Record<string, number> }
    const pages = members.map(({ key: groupId }) => {
      const result = bySection.get(groupId)
      const counts = result?.counts ?? emptyCounts
      const estimates =
        unit === null || phaseOf === null || groupId === "ungrouped"
          ? null
          : summarizeEstimates(
              estimatedBySprint.get(groupId) ?? [],
              unit,
              phaseOf
            )
      return {
        section: {
          key: sprintSectionKey(groupId === "ungrouped" ? null : groupId),
          count: query.status?.length
            ? [...new Set(query.status)].reduce(
                (sum, status) => sum + (counts.byStatus[status] ?? 0),
                0
              )
            : counts.total,
          page: ticketPage(
            result?.entries ?? [],
            query,
            view,
            TICKET_LIST_LIMIT
          ),
          estimates
        },
        counts
      }
    })
    const byStatus: Record<string, number> = {}
    for (const { counts } of pages) {
      for (const [status, count] of Object.entries(counts.byStatus)) {
        byStatus[status] = (byStatus[status] ?? 0) + count
      }
    }
    const sections = pages.map(({ section }) => section)
    return {
      total: sections.reduce((sum, section) => sum + section.count, 0),
      counts: {
        total: pages.reduce((sum, { counts }) => sum + counts.total, 0),
        byStatus
      },
      sections
    }
  })

  const parentSectionQuery = (query: TicketListQuery) => ({
    ...query,
    type: query.type?.length ? query.type : undefined,
    excludeType: [...(query.excludeType ?? []), EPIC_TYPE],
    parent: undefined,
    groupId: undefined,
    cursor: undefined
  })

  const parentSectionsOf = Effect.fn("TicketQueries.parentSectionsOf")(
    function* (
      scope: Effect.Success<ReturnType<typeof queryable>>,
      query: TicketListQuery,
      sections: "parent" | "ticketParent",
      members: TicketIndex.TicketIndexMembers | undefined
    ) {
      return yield* ticketIndex.querySections(
        scope,
        parentSectionQuery(query),
        {
          viewerId: scope.userId,
          members,
          limit: TICKET_LIST_LIMIT + 1,
          sections
        }
      )
    }
  )

  const toParentSections = (
    sectionsWanted: ReadonlyArray<
      Readonly<{ key: EpicSectionKey; parent: TicketParent | null }>
    >,
    bySection: TicketIndex.TicketIndexSections,
    query: TicketListQuery,
    view: Effect.Success<typeof gitView>,
    keep: (section: TicketEpicSection) => boolean
  ) => {
    const emptyCounts = { total: 0, byStatus: {} as Record<string, number> }
    const pages = sectionsWanted.map(({ key, parent }) => {
      const result = bySection.get(key)
      const counts = result?.counts ?? emptyCounts
      return {
        section: {
          key,
          parent,
          count: query.status?.length
            ? [...new Set(query.status)].reduce(
                (sum, status) => sum + (counts.byStatus[status] ?? 0),
                0
              )
            : counts.total,
          page: ticketPage(
            result?.entries ?? [],
            query,
            view,
            TICKET_LIST_LIMIT
          )
        },
        counts
      }
    })
    const byStatus: Record<string, number> = {}
    for (const { counts } of pages) {
      for (const [status, count] of Object.entries(counts.byStatus)) {
        byStatus[status] = (byStatus[status] ?? 0) + count
      }
    }
    const sections = pages.map(({ section }) => section).filter(keep)
    return {
      total: sections.reduce((sum, section) => sum + section.count, 0),
      counts: {
        total: pages.reduce((sum, { counts }) => sum + counts.total, 0),
        byStatus
      },
      sections
    }
  }

  const byTitle = (entries: ReadonlyArray<TicketIndex.TicketIndexQueryEntry>) =>
    entries
      .map(({ entry }) => ({
        key: entry.id,
        parent: { id: entry.id, title: entry.title, type: entry.type }
      }))
      .toSorted((a, b) => a.parent.title.localeCompare(b.parent.title))

  const NO_PARENT_SECTION = { key: EPIC_SECTION_NONE, parent: null } as const

  const epicSectionsWanted = Effect.fnUntraced(function* (
    scope: ProjectScope["Service"]
  ) {
    const epicOptions = { viewerId: scope.userId, limit: EPIC_SECTIONS_LIMIT }
    const [openEpics, archivedEpics] = yield* Effect.all(
      [
        ticketIndex.query(
          scope,
          { type: [EPIC_TYPE], sort: EPIC_SECTION_SORT },
          epicOptions
        ),
        ticketIndex.query(
          scope,
          { type: [EPIC_TYPE], archived: true, sort: EPIC_SECTION_SORT },
          epicOptions
        )
      ],
      { concurrency: "unbounded" }
    )
    return {
      wanted: [...byTitle([...openEpics, ...archivedEpics]), NO_PARENT_SECTION],
      archivedIds: new Set<string>(archivedEpics.map(({ entry }) => entry.id))
    }
  })

  const epicSections = Effect.fn("TicketQueries.epicSections")(function* (
    query: TicketListQuery
  ) {
    const scope = yield* queryable(query)
    const [members, { wanted, archivedIds }, view] = yield* Effect.all(
      [resolveGroupMembers(query.groupId), epicSectionsWanted(scope), gitView],
      { concurrency: "unbounded" }
    )
    const bySection = yield* parentSectionsOf(scope, query, "parent", members)
    return toParentSections(
      wanted,
      bySection,
      query,
      view,
      (section) => section.count > 0 || !archivedIds.has(section.key)
    )
  })

  const parentSectionsWanted = Effect.fnUntraced(function* (
    scope: ProjectScope["Service"],
    bySection: TicketIndex.TicketIndexSections
  ) {
    const parentIds = [...bySection.keys()].filter(
      (key) => key !== EPIC_SECTION_NONE
    )
    const parentOptions = {
      viewerId: scope.userId,
      ticketIds: parentIds,
      limit: parentIds.length
    }
    const [openParents, archivedParents] =
      parentIds.length === 0
        ? [[], []]
        : yield* Effect.all(
            [
              ticketIndex.query(
                scope,
                { sort: EPIC_SECTION_SORT },
                parentOptions
              ),
              ticketIndex.query(
                scope,
                { archived: true, sort: EPIC_SECTION_SORT },
                parentOptions
              )
            ],
            { concurrency: "unbounded" }
          )
    return [...byTitle([...openParents, ...archivedParents]), NO_PARENT_SECTION]
  })

  const parentSections = Effect.fn("TicketQueries.parentSections")(function* (
    query: TicketListQuery
  ) {
    const scope = yield* queryable(query)
    const [members, view] = yield* Effect.all(
      [resolveGroupMembers(query.groupId), gitView],
      { concurrency: "unbounded" }
    )
    const bySection = yield* parentSectionsOf(
      scope,
      query,
      "ticketParent",
      members
    )
    return toParentSections(
      yield* parentSectionsWanted(scope, bySection),
      bySection,
      query,
      view,
      (section) => section.count > 0 || section.key === EPIC_SECTION_NONE
    )
  })

  const viewSequence = Effect.fn("TicketQueries.viewSequence")(function* (
    source: TicketListSource
  ) {
    const scope = yield* queryable(source.query)
    const query = { ...source.query, cursor: undefined }
    const find = (
      ticketQuery: TicketListQuery,
      options: Omit<TicketIndex.TicketIndexSequenceOptions, "viewerId">
    ) =>
      ticketIndex.sequence(scope, ticketQuery, {
        ...options,
        viewerId: scope.userId
      })
    if (TicketListSource.isAnyOf(["sprintBoard"])(source)) {
      const documents = yield* groups.documents()
      if (!documents.some((group) => group.id === source.groupId)) {
        return yield* new NotFound()
      }
      return yield* find(
        {
          ...query,
          groupId: undefined,
          archived: undefined,
          subTickets: "nested"
        },
        {
          members: groupMembers(documents, [source.groupId]),
          sections: TicketIndex.TicketIndexSectionOrder.status(),
          within: {
            sort: { key: "manual", dir: "asc" },
            nestAcrossSections: true
          }
        }
      )
    }
    const within = { sort: query.sort }
    switch (source.grouping) {
      case "status": {
        const members = yield* resolveGroupMembers(query.groupId)
        return yield* find(query, {
          members,
          sections: TicketIndex.TicketIndexSectionOrder.status(),
          within
        })
      }
      case "sprint": {
        const members = yield* sprintSectionMembers(query)
        return yield* find(
          { ...query, groupId: undefined },
          {
            sections: TicketIndex.TicketIndexSectionOrder.explicit({
              sections: members
            }),
            within
          }
        )
      }
      case "epic": {
        const [members, { wanted }] = yield* Effect.all(
          [resolveGroupMembers(query.groupId), epicSectionsWanted(scope)],
          { concurrency: "unbounded" }
        )
        return yield* find(parentSectionQuery(query), {
          members,
          sections: TicketIndex.TicketIndexSectionOrder.parent({
            keys: wanted.map(({ key }) => key)
          }),
          within
        })
      }
      case "parent": {
        const members = yield* resolveGroupMembers(query.groupId)
        const wanted = yield* parentSectionsWanted(
          scope,
          yield* parentSectionsOf(scope, query, "ticketParent", members)
        )
        return yield* find(parentSectionQuery(query), {
          members,
          sections: TicketIndex.TicketIndexSectionOrder.ticketParent({
            keys: wanted.map(({ key }) => key)
          }),
          within
        })
      }
    }
  })

  const childSequence = Effect.fn("TicketQueries.childSequence")(function* (
    ticketId: string
  ) {
    const [entry] = yield* ticketIndex.list(yield* ProjectScope, [ticketId])
    const parent = entry?.parent ?? null
    if (parent === null) return null
    const query = { parent: [parent.id], sort: CHILD_TICKET_SORT }
    const scope = yield* queryable(query)
    const tickets = yield* ticketIndex.sequence(scope, query, {
      viewerId: scope.userId,
      sections: TicketIndex.TicketIndexSectionOrder.explicit({
        sections: [{ key: parent.id }]
      }),
      within: { sort: CHILD_TICKET_SORT }
    })
    return {
      within: isEpic(parent) ? "epic" : "parent",
      tickets
    } satisfies TicketSequence
  })

  const sequence = Effect.fn("TicketQueries.sequence")(function* (
    ticketId: string,
    source: TicketListSource | undefined
  ) {
    if (source !== undefined) {
      const tickets = yield* viewSequence(source)
      if (tickets.some((ticket) => ticket.id === ticketId)) {
        return { within: "view", tickets } satisfies TicketSequence
      }
    }
    return yield* childSequence(ticketId)
  })

  const detailReader = Effect.fnUntraced(function* (
    scope: ProjectScope["Service"],
    ids: ReadonlyArray<string>,
    read: TicketView.TicketDocumentReader,
    view: Effect.Effect<GitView>,
    meta: Effect.Effect<ReadonlyMap<string, TicketIndex.TicketDetailMeta>>
  ) {
    const { orgSlug, slug } = scope
    const resolveSynced = yield* library.syncedResolver(orgSlug, slug)
    const idSet = new Set(ids)
    const related = yield* Effect.cached(
      Effect.gen(function* () {
        const documents = (yield* Effect.forEach(
          ids,
          (id) => Effect.exit(read(id)),
          { concurrency: 8 }
        )).flatMap((exit) => (Exit.isSuccess(exit) ? [exit.value] : []))
        const missingParentIds = [
          ...new Set(
            documents.flatMap(({ parent }) =>
              parent && !idSet.has(parent) ? [parent] : []
            )
          )
        ]
        const [people, extraParents, relations] = yield* Effect.all(
          [
            users.findManyByIds([
              ...new Set(
                documents.flatMap(({ createdBy, updatedBy }) => [
                  createdBy,
                  updatedBy
                ])
              )
            ]),
            ticketIndex.detailMeta(scope, missingParentIds),
            ticketIndex.relationsOfMany(
              scope,
              documents.map((document) => document.id)
            )
          ],
          { concurrency: "unbounded" }
        )
        return {
          people: new Map<string, UserSummary>(
            people.map((user) => [user.id, user])
          ),
          extraParents,
          relations
        }
      })
    )
    return Effect.fnUntraced(function* (id: string) {
      const document = yield* read(id)
      const [git, metaMap, batch, body] = yield* Effect.all(
        [view, meta, related, resolveSynced(document.body)],
        { concurrency: "unbounded" }
      )
      const { people, extraParents } = batch
      const relations =
        batch.relations.get(document.id) ??
        (yield* ticketIndex.relationsOf(scope, document.id))
      const entry = metaMap.get(id)
      const parentEntry = document.parent
        ? (metaMap.get(document.parent) ?? extraParents.get(document.parent))
        : undefined
      const detail = documentToDetail(
        document,
        git,
        people.get(document.createdBy) ?? null,
        people.get(document.updatedBy) ?? null,
        parentOfEntry(parentEntry),
        entry?.branchDeletedAt ?? null,
        relations
      )
      return yield* withMissingAttachments(
        orgSlug,
        {
          ...detail,
          ...visibleDueHistory(scope, document),
          body,
          subTicketCount: entry?.subTicketCount ?? 0,
          subTicketDoneCount: entry?.subTicketDoneCount ?? 0
        },
        document.commentsRegion
      )
    })
  })

  const childPages = Effect.fnUntraced(function* (
    ids: ReadonlyArray<TicketId>,
    knownIds: ReadonlySet<string> | ReadonlyMap<string, unknown>,
    view: GitView
  ) {
    const query = { parent: ids, sort: CHILD_TICKET_SORT }
    const scope = yield* queryable(query)
    const limit = (TICKET_LIST_LIMIT + 1) * ids.length
    const found =
      ids.length === 0
        ? []
        : yield* ticketIndex.query(scope, query, {
            viewerId: scope.userId,
            limit
          })
    const byParent = new Map<string, Array<TicketIndex.TicketIndexQueryEntry>>()
    for (const row of found) {
      const parent = row.entry.parent?.id
      if (parent === undefined) continue
      byParent.set(parent, [...(byParent.get(parent) ?? []), row])
    }
    const complete = found.length < limit
    return new Map(
      ids.flatMap((id) => {
        const children = byParent.get(id) ?? []
        return (complete && knownIds.has(id)) ||
          children.length > TICKET_LIST_LIMIT
          ? [
              [
                id,
                ticketPage(children, query, view, TICKET_LIST_LIMIT)
              ] as const
            ]
          : []
      })
    )
  })

  const get = Effect.fn("TicketQueries.get")(function* (id: string) {
    const scope = yield* ProjectScope
    const document = yield* Effect.cached(readTicket(scope, id))
    const view = yield* Effect.cached(gitViewOf(scope))
    const meta = yield* Effect.cached(ticketIndex.detailMeta(scope, [id]))
    const detail = yield* detailReader(scope, [id], () => document, view, meta)
    return yield* detail(id)
  })

  const prepareContent = Effect.fn("TicketQueries.prepareContent")(function* (
    ids: ReadonlyArray<TicketId>
  ) {
    const scope = yield* ProjectScope
    const cachedReads = yield* Effect.forEach(ids, (id) =>
      Effect.map(
        Effect.cached(readTicket(scope, id)),
        (document) => [id, document] as const
      )
    )
    const documents = new Map<string, (typeof cachedReads)[number][1]>(
      cachedReads
    )
    const read: TicketView.TicketDocumentReader = (id) =>
      documents.get(id) ?? readTicket(scope, id)
    const view = yield* Effect.cached(gitViewOf(scope))
    const meta = yield* Effect.cached(ticketIndex.detailMeta(scope, ids))
    const indexed = yield* Effect.cached(
      ticketIndex
        .list(scope, ids)
        .pipe(
          Effect.map(
            (entries) =>
              new Map<string, TicketIndex.TicketIndexEntry>(
                entries.map((entry) => [entry.id, entry])
              )
          )
        )
    )
    const detail = yield* detailReader(scope, ids, read, view, meta)
    const pages = yield* Effect.cached(
      Effect.all([view, meta], { concurrency: "unbounded" }).pipe(
        Effect.flatMap(([git, metaMap]) => childPages(ids, metaMap, git)),
        Effect.provideService(ProjectScope, scope)
      )
    )
    const children = (id: TicketId) =>
      Effect.flatMap(pages, (found) => {
        const page = found.get(id)
        return page === undefined
          ? list({ parent: [id], sort: CHILD_TICKET_SORT })
          : Effect.succeed(page)
      }).pipe(Effect.provideService(ProjectScope, scope))
    const summary = (id: TicketId) =>
      Effect.all([view, indexed], { concurrency: "unbounded" }).pipe(
        Effect.flatMap(([git, entries]) => {
          const entry = entries.get(id)
          return entry === undefined
            ? Effect.fail(new NotFound())
            : Effect.succeed(indexEntryToTicket(entry, git))
        })
      )
    return { read, detail, children, summary }
  })

  const movedTo = Effect.fn("TicketQueries.movedTo")(function* (id: string) {
    const scope = yield* ProjectScope
    const found = yield* ticketIndex.movedTo(scope, id)
    if (found === null) return yield* new NotFound()
    const destination = yield* access.project(scope.orgSlug, found.projectSlug)
    if (!destination.permissions.can({ ticket: ["read"] })) {
      return yield* new NotFound()
    }
    return decodeMovedTicketLocation({
      projectSlug: found.projectSlug,
      id: found.ticketId
    })
  })

  return TicketQueries.of({
    movedTo,
    mine,
    mineByProject,
    recent,
    sections,
    sprintSections,
    epicSections,
    parentSections,
    sequence,
    list,
    count,
    search,
    titles,
    textSearch,
    listInGroup,
    tagUsageCounts,
    prepareContent,
    get
  })
})

export const layer = Layer.effect(TicketQueries, make)
