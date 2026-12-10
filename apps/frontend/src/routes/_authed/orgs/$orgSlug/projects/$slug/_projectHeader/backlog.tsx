import { createFileRoute, redirect } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { currentUserId } from "@/features/auth/atoms/auth"
import { project, projectRequest } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { backlog, backlogRequest } from "@/features/tickets/atoms/backlog"
import { epicsRequest, projectEpics } from "@/features/tickets/atoms/epics"
import {
  epicSections,
  epicSectionsRequest
} from "@/features/tickets/atoms/epicSections"
import {
  sprintSections,
  sprintSectionsRequest
} from "@/features/tickets/atoms/sprintSections"
import {
  readBacklogGrouping,
  writeBacklogGrouping
} from "@/features/tickets/lib/backlogGrouping"
import {
  BacklogSearch,
  ticketQueryFromSearch
} from "@/features/tickets/lib/ticketSearch"
import { readViewPreference } from "@/hooks/useViewPreference"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/backlog"
)({
  component: () => null,
  beforeLoad: ({
    context: { registry },
    params: { orgSlug, slug },
    search,
    location,
    preload
  }) => {
    if (search.group === undefined || preload) return
    const viewerId = registry.get(currentUserId)
    if (viewerId !== undefined)
      writeBacklogGrouping(viewerId, orgSlug, slug, search.group)
    throw redirect({
      to: "/orgs/$orgSlug/projects/$slug/backlog",
      params: { orgSlug, slug },
      search: { ...search, group: undefined },
      hash: location.hash,
      replace: true
    })
  },
  loaderDeps: ({ search }) => search,
  loader: ({
    context: { registry },
    params: { orgSlug, slug },
    deps: search
  }) => {
    const query = ticketQueryFromSearch(search)
    registry.mount(project(projectRequest(orgSlug, slug)))()
    registry.mount(sprintList(sprintListRequest(orgSlug, slug)))()
    registry.mount(statusesFor(statusesRequest(orgSlug, slug)))()
    registry.mount(projectEpics(epicsRequest(orgSlug, slug)))()
    const viewerId = registry.get(currentUserId)
    const view = search.view ?? readViewPreference(orgSlug, slug, "backlog")
    const grouping =
      view === "board"
        ? "status"
        : (search.group ??
          (viewerId === undefined
            ? undefined
            : readBacklogGrouping(viewerId, orgSlug, slug)))
    if (grouping === "status" || grouping === undefined) {
      registry.mount(backlog(backlogRequest(orgSlug, slug, query)))()
    }
    if (grouping === "sprint") {
      registry.mount(
        sprintSections(sprintSectionsRequest(orgSlug, slug, query))
      )()
    }
    if (grouping === "epic" || grouping === "parent") {
      registry.mount(
        epicSections(epicSectionsRequest(orgSlug, slug, query, grouping))
      )()
    }
    return {
      crumb: Crumb.static({
        label: m.project_detail_tab_backlog(),
        to: "/orgs/$orgSlug/projects/$slug/backlog",
        params: { orgSlug, slug }
      })
    }
  },
  validateSearch: Schema.toStandardSchemaV1(BacklogSearch)
})
