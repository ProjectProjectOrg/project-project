import { GroupId, TicketListQuery } from "@pp/shared"
import { useMatches, useNavigate, useRouter } from "@tanstack/react-router"
import * as Schema from "effect/Schema"
import { Activity, useDeferredValue, useEffect, useMemo, useState } from "react"

import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import { ListSavedViewContext } from "@/features/tickets/hooks/listSavedView"
import {
  normalizeEstimateFilter,
  normalizeEstimateSort
} from "@/features/tickets/lib/estimateMeta"
import {
  ticketQueryFromSearch,
  ticketSearchFromQuery,
  type TicketListSearch
} from "@/features/tickets/lib/ticketSearch"
import { useProjectView } from "@/hooks/useViewPreference"

import { SprintDetail } from "../../sprints/components/SprintDetail"
import { BacklogView } from "../../tickets/components/ticket-list/BacklogView"
import { ProjectTicketLayout } from "../../tickets/components/ticket-list/ProjectTicketLayout"

const decodeGroupId = Schema.decodeUnknownSync(GroupId)
const defaultTicketListQuery = Schema.decodeSync(TicketListQuery)({})

const forView = (query: TicketListQuery, view: string) => {
  if (view !== "board" || query.status === undefined) return query
  const { status: _status, ...rest } = query
  return rest
}

function useNormalizedSearch(activeSearch: TicketListSearch | undefined) {
  const navigate = useNavigate()
  const router = useRouter()
  const { estimation } = useProject()
  const activeQuery = useMemo(
    () => activeSearch && ticketQueryFromSearch(activeSearch),
    [activeSearch]
  )
  const activeSort = activeQuery?.sort
  const normalizedSort = activeSort
    ? normalizeEstimateSort(estimation, activeSort)
    : undefined
  const activeEstimate = activeSearch?.estimate
  const normalizedEstimate = useMemo(
    () => normalizeEstimateFilter(estimation, activeEstimate),
    [estimation, activeEstimate]
  )
  useEffect(() => {
    if (!activeQuery) return
    if (
      (!activeEstimate?.length ||
        normalizedEstimate?.length === activeEstimate.length) &&
      normalizedSort === activeSort
    )
      return
    void navigate({
      to: router.state.location.pathname,
      search: (previous) => ({
        ...ticketSearchFromQuery({
          ...activeQuery,
          estimate: normalizedEstimate,
          sort: normalizedSort ?? activeQuery.sort,
          cursor: undefined
        }),
        view: previous.view,
        savedView: previous.savedView
      }),
      replace: true,
      resetScroll: false
    })
  }, [
    activeQuery,
    normalizedEstimate,
    activeEstimate,
    normalizedSort,
    activeSort,
    navigate,
    router
  ])
}

function useRetainedMatches() {
  const backlog = useMatches({
    select: (matches) =>
      matches.find(
        (match) =>
          match.routeId ===
          "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/backlog"
      )
  })
  const sprint = useMatches({
    select: (matches) =>
      matches.find(
        (match) =>
          match.routeId ===
          "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/sprints/$groupId"
      )
  })
  const [lastBacklog, setLastBacklog] = useState(backlog?.search)
  const [lastSprint, setLastSprint] = useState(
    sprint && {
      groupId: sprint.params.groupId,
      search: sprint.search
    }
  )
  if (backlog && lastBacklog !== backlog.search) setLastBacklog(backlog.search)
  if (
    sprint &&
    (lastSprint?.groupId !== sprint.params.groupId ||
      lastSprint.search !== sprint.search)
  ) {
    setLastSprint({ groupId: sprint.params.groupId, search: sprint.search })
  }
  return { backlog, sprint, lastBacklog, lastSprint }
}

export function RetainedProjectViews() {
  const { orgSlug, slug } = useProjectRoute()
  const { estimation } = useProject()
  const router = useRouter()
  const navigate = useNavigate()
  const { backlog, sprint, lastBacklog, lastSprint } = useRetainedMatches()
  useNormalizedSearch((sprint ?? backlog)?.search)
  // The stored view updates synchronously (it's an external store), which
  // rendered the whole new list or board inside the click. Deferred, the
  // switcher answers in the click's own frame and the view renders after it
  // without blocking a paint.
  const backlogView = useDeferredValue(
    useProjectView(orgSlug, slug, lastBacklog?.view, "backlog").view
  )
  const sprintView = useDeferredValue(
    useProjectView(orgSlug, slug, lastSprint?.search.view, "sprints").view
  )
  const boardActive = (sprint ? sprintView : backlogView) === "board"
  const querySearch = (
    query: TicketListQuery,
    previous: Pick<TicketListSearch, "status">
  ) => {
    const nextSearch = ticketSearchFromQuery({
      ...query,
      estimate: normalizeEstimateFilter(estimation, query.estimate),
      sort: normalizeEstimateSort(estimation, query.sort)
    })
    return {
      ...nextSearch,
      status: boardActive ? previous.status : nextSearch.status,
      cursor: undefined
    }
  }
  const updateQuery = (query: TicketListQuery) => {
    void navigate({
      to: router.state.location.pathname,
      search: (previous) => ({
        ...querySearch(query, previous),
        view: previous.view,
        savedView: previous.savedView
      }),
      replace: true,
      resetScroll: false
    })
  }
  const prefetchQuery = (query: TicketListQuery) => {
    void router.preloadRoute({
      to: router.state.location.pathname,
      search: (previous) => ({
        ...querySearch(query, previous),
        view: previous.view,
        savedView: previous.savedView
      })
    })
  }
  const backlogQuery = useMemo(() => {
    if (!lastBacklog) return defaultTicketListQuery
    const query = ticketQueryFromSearch(lastBacklog)
    const normalized = normalizeEstimateFilter(estimation, query.estimate)
    const next = {
      ...query,
      estimate: normalized,
      sort: normalizeEstimateSort(estimation, query.sort)
    }
    return forView(next, backlogView)
  }, [lastBacklog, estimation, backlogView])
  const sprintId = lastSprint ? decodeGroupId(lastSprint.groupId) : null
  const sprintQuery = useMemo(() => {
    if (!lastSprint) return defaultTicketListQuery
    const query = ticketQueryFromSearch(lastSprint.search)
    const normalized = normalizeEstimateFilter(estimation, query.estimate)
    const next = {
      ...query,
      estimate: normalized,
      sort: normalizeEstimateSort(estimation, query.sort),
      groupId: sprintId ? [sprintId] : query.groupId
    }
    return forView(next, sprintView)
  }, [lastSprint, sprintId, estimation, sprintView])

  return (
    <Activity mode={backlog || sprint ? "visible" : "hidden"}>
      {(lastBacklog || lastSprint) && (
        <ProjectTicketLayout
          groupId={sprint ? sprintId : null}
          view={sprint ? sprintView : backlogView}
          query={sprint ? sprintQuery : backlogQuery}
          onQueryChange={updateQuery}
          onQueryPrefetch={prefetchQuery}
        >
          {({ grouping, preferencesKey, reorder }) => (
            <>
              <Activity mode={backlog ? "visible" : "hidden"}>
                {lastBacklog && (
                  <ListSavedViewContext value={lastBacklog.savedView}>
                    <BacklogView
                      view={backlogView === "board" ? "board" : "list"}
                      query={backlogQuery}
                      onQueryChange={updateQuery}
                      grouping={grouping}
                      preferencesKey={preferencesKey}
                      reorder={reorder}
                    />
                  </ListSavedViewContext>
                )}
              </Activity>
              <Activity mode={sprint ? "visible" : "hidden"}>
                {lastSprint && sprintId && (
                  <ListSavedViewContext
                    key={sprintId}
                    value={lastSprint.search.savedView}
                  >
                    <SprintDetail
                      groupId={sprintId}
                      view={sprintView}
                      listQuery={sprintQuery}
                      reorder={reorder}
                    />
                  </ListSavedViewContext>
                )}
              </Activity>
            </>
          )}
        </ProjectTicketLayout>
      )}
    </Activity>
  )
}
