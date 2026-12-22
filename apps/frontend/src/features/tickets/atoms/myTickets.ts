import {
  assigneeCountsAs,
  type AssignedStatusCount,
  type BulkDeleteTicketsInput,
  type MyTicketsSearchQuery,
  type OrgTicketRow,
  type Project,
  type RecentTicketActivity,
  type Ticket,
  type TicketId
} from "@pp/shared"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import { Api } from "@/api/Api"
import { Keys, projectScope } from "@/api/keys"
import { query } from "@/api/query"
import type { OptimisticView } from "@/api/viewMutation"
import {
  projectsFor,
  projectsRequest
} from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import {
  bulkAssignTicketSprint,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import {
  mergeStatusColumns,
  placeInColumns,
  type PlacedColumn
} from "@/features/statuses/lib/statusColumns"
import { getLocale } from "@/paraglide/runtime"

import { deletedTicketIds } from "../lib/deletedTickets"
import { applyTicketPatch, type TicketPrediction } from "../lib/ticketPatch"
import { ticketRowActions } from "./markRowRelation"
import {
  bulkTicketUpdate,
  coalescingTicketUpdate,
  loadNextPage,
  readLoadedPages,
  type BulkTicketUpdateAtom,
  type TicketUpdates
} from "./ticketRows"

type MyTicketsDue = NonNullable<MyTicketsSearchQuery["due"]>

type OrgTicketsView = "myTickets" | "myTicketsByProject" | "recentTickets"

export type OrgTicketsRequest<View extends OrgTicketsView = OrgTicketsView> =
  Readonly<{
    _view: View
    params: Readonly<{ orgSlug: string }>
    q?: string
    finished?: true
    due?: MyTicketsDue
  }>

export type MyTicketsRequest = OrgTicketsRequest<"myTickets">
export type MyTicketsByProjectRequest = OrgTicketsRequest<"myTicketsByProject">
export type RecentTicketsRequest = OrgTicketsRequest<"recentTickets">

export type MyTicketsScope = Readonly<{
  q?: string
  finished?: boolean
  due?: MyTicketsDue
}>

export const dueSoonScope = ({ q }: MyTicketsScope) =>
  ({ q, due: "soon" }) satisfies MyTicketsScope

const scopeOf = ({ q = "", finished = false, due }: MyTicketsScope) => ({
  ...(q.trim() === "" ? {} : { q: q.trim() }),
  ...(finished ? { finished: true as const } : {}),
  ...(due === undefined ? {} : { due })
})

export const myTicketsRequest = (orgSlug: string, scope: MyTicketsScope = {}) =>
  ({
    _view: "myTickets",
    params: { orgSlug },
    ...scopeOf(scope)
  }) satisfies MyTicketsRequest

export const myTicketsByProjectRequest = (
  orgSlug: string,
  scope: MyTicketsScope = {}
) =>
  ({
    _view: "myTicketsByProject",
    params: { orgSlug },
    ...scopeOf(scope)
  }) satisfies MyTicketsByProjectRequest

const searchQuery = (req: OrgTicketsRequest) => ({
  ...(req.q === undefined ? {} : { q: req.q }),
  ...(req.finished ? { finished: "include" as const } : {}),
  ...(req.due === undefined ? {} : { due: req.due })
})

export const recentTicketsRequest = (orgSlug: string) =>
  ({
    _view: "recentTickets",
    params: { orgSlug }
  }) as const

export type OrgTicket = Readonly<{
  project: Project
  ticket: Ticket
  activity: RecentTicketActivity | null
}>

export type OrgTicketsValue = Readonly<{
  tickets: ReadonlyArray<OrgTicket>
  nextCursor: string | null
  total: number
  statusCounts: ReadonlyArray<AssignedStatusCount>
}>

export type CountedColumn = PlacedColumn<OrgTicket> &
  Readonly<{ count: number }>

export type MyTicketBoardValue = Readonly<{
  columns: ReadonlyArray<CountedColumn>
  nextCursor: string | null
  total: number
  open: Readonly<{ tickets: number; projects: number }>
}>

export type ProjectTicketGroup = Readonly<{
  project: Project
  total: number
  tickets: ReadonlyArray<OrgTicket>
}>

export type MyTicketsByProjectValue = Readonly<{
  groups: ReadonlyArray<ProjectTicketGroup>
}>

type ScopedRequest = Readonly<{
  req: OrgTicketsRequest
  scopes: ReadonlyArray<string>
}>

const scopedOf = (
  req: OrgTicketsRequest,
  projects: ReadonlyArray<Project>
) => ({
  req,
  scopes: projects.map((project) =>
    projectScope(req.params.orgSlug, project.slug)
  )
})

const listensTo = ({ req, scopes }: ScopedRequest) => [
  ...scopes.map(Keys.ticketLists),
  Keys.orgMembers(req.params.orgSlug)
]

const mineQuery = (scoped: ScopedRequest, cursor: string | undefined) =>
  query("tickets", "mine", {
    params: scoped.req.params,
    query: {
      ...(cursor === undefined ? {} : { cursor }),
      ...searchQuery(scoped.req)
    },
    reactivityKeys: listensTo(scoped)
  })

const mineByProjectQuery = (scoped: ScopedRequest) =>
  query("tickets", "mineByProject", {
    params: scoped.req.params,
    query: searchQuery(scoped.req),
    reactivityKeys: listensTo(scoped)
  })

const recentQuery = (scoped: ScopedRequest) =>
  query("tickets", "recent", {
    params: scoped.req.params,
    reactivityKeys: [
      ...listensTo(scoped),
      ...scoped.scopes.map(Keys.ticketComments)
    ]
  })

const withProjects = (
  projects: ReadonlyArray<Project>,
  rows: ReadonlyArray<
    OrgTicketRow & Readonly<{ activity?: RecentTicketActivity }>
  >
) => {
  const bySlug = new Map(projects.map((project) => [project.slug, project]))
  return rows.flatMap(({ projectSlug, ticket, activity }) => {
    const project = bySlug.get(projectSlug)
    return project ? [{ project, ticket, activity: activity ?? null }] : []
  })
}

const dedupeRows = <Row extends OrgTicketRow>(rows: ReadonlyArray<Row>) => {
  const seen = new Set<string>()
  return rows.filter((row) => {
    const id = `${row.projectSlug}/${row.ticket.id}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

const byProjectName = (a: Project, b: Project) =>
  a.name.localeCompare(b.name, getLocale(), { sensitivity: "base" }) ||
  a.slug.localeCompare(b.slug)

const visibleProjects = (req: OrgTicketsRequest) =>
  projectsFor(projectsRequest(req.params.orgSlug))

const loadedPages = Atom.family((_req: MyTicketsRequest) =>
  Atom.make(0).pipe(Atom.setIdleTTL("2 minutes"))
)

const myTicketsView = (req: MyTicketsRequest) => {
  let lastScoped: ScopedRequest | undefined
  return Atom.readable(
    (get) => {
      const visible = get(visibleProjects(req))
      return AsyncResult.flatMap(visible, (projects) => {
        const scoped = scopedOf(req, projects)
        lastScoped = scoped
        const first = get(mineQuery(scoped, undefined))
        return AsyncResult.flatMap(first, (firstPage) => {
          const pages = readLoadedPages(
            get,
            firstPage,
            get(loadedPages(req)),
            (cursor) => mineQuery(scoped, cursor)
          )
          return AsyncResult.success<OrgTicketsValue>(
            {
              tickets: withProjects(projects, dedupeRows(pages.items)),
              nextCursor: pages.nextCursor,
              total: firstPage.total,
              statusCounts: firstPage.statusCounts
            },
            { waiting: visible.waiting || first.waiting || pages.waiting }
          )
        })
      })
    },
    (refresh) => {
      refresh(visibleProjects(req))
      if (lastScoped) refresh(mineQuery(lastScoped, undefined))
    }
  )
}

const myTicketsByProjectView = (req: MyTicketsByProjectRequest) => {
  let lastScoped: ScopedRequest | undefined
  return Atom.readable(
    (get) => {
      const visible = get(visibleProjects(req))
      return AsyncResult.flatMap(visible, (projects) => {
        const scoped = scopedOf(req, projects)
        lastScoped = scoped
        const bySlug = new Map(
          projects.map((project) => [project.slug, project])
        )
        return AsyncResult.map(
          AsyncResult.all([visible, get(mineByProjectQuery(scoped))]),
          ([, previews]) => {
            const value: MyTicketsByProjectValue = {
              groups: previews
                .flatMap(({ projectSlug, total, tickets }) => {
                  const project = bySlug.get(projectSlug)
                  if (!project) return []
                  return [
                    {
                      project,
                      total,
                      tickets: tickets.map((ticket) => ({
                        project,
                        ticket,
                        activity: null
                      }))
                    }
                  ]
                })
                .toSorted((a, b) => byProjectName(a.project, b.project))
            }
            return value
          }
        )
      })
    },
    (refresh) => {
      refresh(visibleProjects(req))
      if (lastScoped) refresh(mineByProjectQuery(lastScoped))
    }
  )
}

const recentTicketsView = (req: RecentTicketsRequest) => {
  let lastScoped: ScopedRequest | undefined
  return Atom.readable(
    (get) => {
      const visible = get(visibleProjects(req))
      return AsyncResult.flatMap(visible, (projects) => {
        const scoped = scopedOf(req, projects)
        lastScoped = scoped
        return AsyncResult.map(
          AsyncResult.all([visible, get(recentQuery(scoped))]),
          ([, rows]) => {
            const tickets = withProjects(projects, rows)
            const value: OrgTicketsValue = {
              tickets,
              nextCursor: null,
              total: tickets.length,
              statusCounts: []
            }
            return value
          }
        )
      })
    },
    (refresh) => {
      refresh(visibleProjects(req))
      if (lastScoped) refresh(recentQuery(lastScoped))
    }
  )
}

export const myTickets = Atom.family((req: MyTicketsRequest) =>
  Atom.optimistic(myTicketsView(req))
)

export const myTicketsByProject = Atom.family(
  (req: MyTicketsByProjectRequest) =>
    Atom.optimistic(myTicketsByProjectView(req))
)

export const recentTickets = Atom.family((req: RecentTicketsRequest) =>
  Atom.optimistic(recentTicketsView(req))
)

export const loadMoreMyTickets = Atom.family((req: MyTicketsRequest) =>
  Api.runtime.fn(
    Effect.fn("loadMoreMyTickets")(function* (
      _input: void,
      get: Atom.FnContext
    ) {
      const current = get(myTickets(req))
      if (!AsyncResult.isSuccess(current) || !current.value.nextCursor)
        return yield* Effect.void
      const visible = get(visibleProjects(req))
      if (!AsyncResult.isSuccess(visible)) return yield* Effect.void
      const scoped = scopedOf(req, visible.value)
      return yield* loadNextPage(get, {
        visibleCursor: () => current.value.nextCursor,
        depth: () => get(loadedPages(req)),
        firstCursor: () => {
          const first = get(mineQuery(scoped, undefined))
          return AsyncResult.isSuccess(first)
            ? first.value.nextCursor
            : undefined
        },
        page: (cursor) => mineQuery(scoped, cursor),
        deepen: (depth) => get.set(loadedPages(req), depth)
      })
    })
  )
)

export type OrgTicketScope<R extends OrgTicketsRequest = OrgTicketsRequest> =
  Readonly<{
    req: R
    viewerId: string
    projectSlug: string
  }>

export type OrgTicketKey<R extends OrgTicketsRequest = OrgTicketsRequest> =
  OrgTicketScope<R> & Readonly<{ id: TicketId }>

export type OrgTicketUpdates = (
  scope: Readonly<{ viewerId: string; projectSlug: string }>
) => TicketUpdates &
  Readonly<{ bulk: BulkTicketUpdateAtom; sprintBulk: BulkTicketUpdateAtom }>

type TicketUpdate = (ticket: Ticket) => Ticket

type PatchView<V> = (value: V, key: OrgTicketKey, update: TicketUpdate) => V

const isKey = (item: OrgTicket, key: OrgTicketKey) =>
  item.project.slug === key.projectSlug && item.ticket.id === key.id

const patchTickets = (
  tickets: ReadonlyArray<OrgTicket>,
  key: OrgTicketKey,
  update: TicketUpdate,
  keeps: boolean | ((ticket: Ticket) => boolean)
) =>
  tickets.flatMap((item) => {
    if (!isKey(item, key)) return [item]
    const ticket = update(item.ticket)
    const kept = typeof keeps === "boolean" ? keeps : keeps(ticket)
    return kept ? [{ ...item, ticket }] : []
  })

const stillMine = (key: OrgTicketKey) => (ticket: Ticket) =>
  ticket.assignees.some((id) => assigneeCountsAs(id, key.viewerId))

const moveStatusCount = (
  counts: ReadonlyArray<AssignedStatusCount>,
  projectSlug: string,
  from: Ticket["status"],
  to: Ticket["status"] | null
) => {
  if (from === to) return counts
  const adjusted = counts.map((entry) =>
    entry.projectSlug !== projectSlug
      ? entry
      : entry.status === from
        ? { ...entry, count: Math.max(0, entry.count - 1) }
        : entry.status === to
          ? { ...entry, count: entry.count + 1 }
          : entry
  )
  const hasTarget =
    to === null ||
    counts.some(
      (entry) => entry.projectSlug === projectSlug && entry.status === to
    )
  return hasTarget
    ? adjusted
    : [...adjusted, { projectSlug, status: to, count: 1 }]
}

const patchMine: PatchView<OrgTicketsValue> = (value, key, update) => {
  const before = value.tickets.find((item) => isKey(item, key))
  const tickets = patchTickets(value.tickets, key, update, stillMine(key))
  if (!before) return { ...value, tickets }
  const after = tickets.find((item) => isKey(item, key))
  return {
    ...value,
    tickets,
    total: after ? value.total : value.total - 1,
    statusCounts: moveStatusCount(
      value.statusCounts,
      key.projectSlug,
      before.ticket.status,
      after ? after.ticket.status : null
    )
  }
}

const patchByProject: PatchView<MyTicketsByProjectValue> = (
  value,
  key,
  update
) => ({
  groups: value.groups.map((group) => {
    if (group.project.slug !== key.projectSlug) return group
    const tickets = patchTickets(group.tickets, key, update, stillMine(key))
    const removed = group.tickets.length - tickets.length
    return { ...group, tickets, total: group.total - removed }
  })
})

const orgProjectTickets = (value: OrgTicketsValue, slug: string) =>
  value.tickets
    .filter((row) => row.project.slug === slug)
    .map((row) => row.ticket)

const deleteOrgTickets = (
  value: OrgTicketsValue,
  slug: string,
  input: BulkDeleteTicketsInput
) => {
  const ids = deletedTicketIds(orgProjectTickets(value, slug), input)
  const removed = value.tickets.filter(
    (row) => row.project.slug === slug && ids.has(row.ticket.id)
  )
  return {
    ...value,
    tickets: value.tickets.filter(
      (row) => row.project.slug !== slug || !ids.has(row.ticket.id)
    ),
    total: Math.max(0, value.total - removed.length),
    statusCounts: removed.reduce(
      (counts, row) => moveStatusCount(counts, slug, row.ticket.status, null),
      value.statusCounts
    )
  }
}

const bindOrgTicketUpdates = <R extends OrgTicketsRequest, V, E>(
  name: string,
  view: (req: R) => OptimisticView<V, E>,
  patch: PatchView<V>,
  remove: (value: V, slug: string, input: BulkDeleteTicketsInput) => V,
  tickets: (value: V, slug: string) => ReadonlyArray<Ticket>
) => {
  const rows = Atom.family((scope: OrgTicketScope<R>) => {
    const source = view(scope.req)
    const path = { orgSlug: scope.req.params.orgSlug, slug: scope.projectSlug }
    const predict = (value: V, id: TicketId, edit: TicketPrediction) =>
      patch(value, { ...scope, id }, (ticket) => applyTicketPatch(ticket, edit))
    return {
      patch: Atom.family((id: TicketId) =>
        coalescingTicketUpdate(source, {
          name,
          path: { ...path, id },
          predict: (value, input) => predict(value, id, input),
          confirm: (value, { ticket }) =>
            patch(value, { ...scope, id }, () => ticket)
        })
      ),
      bulk: bulkTicketUpdate(source, {
        name,
        path,
        predict,
        viewerId: scope.viewerId
      }),
      sprintBulk: bulkAssignTicketSprint(
        sprintListRequest(path.orgSlug, path.slug)
      ),
      ...ticketRowActions(source, path, {
        patch: predict,
        drop: (value, input) => remove(value, scope.projectSlug, input),
        tickets: (value) => tickets(value, scope.projectSlug)
      })
    }
  })
  return Atom.family(
    (req: R) =>
      (({ viewerId, projectSlug }) =>
        rows({ req, viewerId, projectSlug })) satisfies OrgTicketUpdates
  )
}

export const myTicketUpdates = bindOrgTicketUpdates(
  "updateMyTicket",
  myTickets,
  patchMine,
  deleteOrgTickets,
  orgProjectTickets
)

export const projectTicketUpdates = bindOrgTicketUpdates(
  "updateProjectTicket",
  myTicketsByProject,
  patchByProject,
  (value, slug, input) => ({
    groups: value.groups.map((group) => {
      if (group.project.slug !== slug) return group
      const ids = deletedTicketIds(
        group.tickets.map((row) => row.ticket),
        input
      )
      const tickets = group.tickets.filter((row) => !ids.has(row.ticket.id))
      return {
        ...group,
        tickets,
        total: group.total - (group.tickets.length - tickets.length)
      }
    })
  }),
  (value, slug) =>
    value.groups
      .find((group) => group.project.slug === slug)
      ?.tickets.map((row) => row.ticket) ?? []
)

const statusesOf = (req: MyTicketsRequest, slug: string) =>
  statusesFor(statusesRequest(req.params.orgSlug, slug))

export const myTicketBoard = Atom.family((req: MyTicketsRequest) => {
  let lastSlugs: ReadonlyArray<string> = []
  return Atom.readable(
    (get) => {
      const mine = get(myTickets(req))
      return AsyncResult.flatMap(mine, ({ tickets, statusCounts }) => {
        const slugs = [
          ...new Set([
            ...tickets.map(({ project }) => project.slug),
            ...statusCounts.map(({ projectSlug }) => projectSlug)
          ])
        ]
        lastSlugs = slugs
        return AsyncResult.map(
          AsyncResult.all([
            mine,
            AsyncResult.all(
              slugs.map((slug) =>
                AsyncResult.map(get(statusesOf(req, slug)), (statuses) => ({
                  projectSlug: slug,
                  statuses
                }))
              )
            )
          ]),
          ([value, projectStatuses]) => {
            const merged = mergeStatusColumns(projectStatuses)
            const countByColumn = new Map<string, number>()
            for (const entry of value.statusCounts) {
              const column = merged.columnKeyFor(
                entry.projectSlug,
                entry.status
              )
              if (column === undefined) continue
              countByColumn.set(
                column,
                (countByColumn.get(column) ?? 0) + entry.count
              )
            }
            const columns = placeInColumns(
              merged,
              value.tickets,
              ({ project, ticket }) => [project.slug, ticket.status]
            ).map((column) => ({
              ...column,
              count: Math.max(
                countByColumn.get(column.key) ?? 0,
                column.items.length
              )
            }))
            const finished = new Set(
              merged.columns
                .filter((column) => column.phase === "finished")
                .map((column) => column.key)
            )
            const open = value.statusCounts.filter((entry) => {
              const column = merged.columnKeyFor(
                entry.projectSlug,
                entry.status
              )
              return column !== undefined && !finished.has(column)
            })
            return {
              columns,
              nextCursor: value.nextCursor,
              total: value.total,
              open: {
                tickets: open.reduce((sum, entry) => sum + entry.count, 0),
                projects: new Set(open.map((entry) => entry.projectSlug)).size
              }
            } satisfies MyTicketBoardValue
          }
        )
      })
    },
    (refresh) => {
      refresh(myTickets(req))
      for (const slug of lastSlugs) refresh(statusesOf(req, slug))
    }
  )
})
