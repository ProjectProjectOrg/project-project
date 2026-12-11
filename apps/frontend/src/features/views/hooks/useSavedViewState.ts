import { useAtomValue } from "@effect/atom-react"
import {
  pickActiveSprint,
  type BacklogGrouping,
  type GroupId,
  type TicketListQuery
} from "@pp/shared"
import { useMatch } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { viewsFor, viewsRequest } from "@/features/views/atoms/views"
import {
  findSavedView,
  isDefaultView,
  sameSettings,
  settingsOf,
  type LiveView
} from "@/features/views/lib/savedViews"

export type SavedViewState = ReturnType<typeof useSavedViewState>

export function useSavedViewState({
  groupId,
  view,
  grouping,
  query
}: Readonly<{
  groupId: GroupId | null
  view: "list" | "board" | "description"
  grouping: BacklogGrouping
  query: TicketListQuery
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const backlogMatch = useMatch({
    from: "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/backlog",
    shouldThrow: false
  })
  const sprintMatch = useMatch({
    from: "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/sprints/$groupId",
    shouldThrow: false
  })
  const sprints = useAtomValue(sprintList(sprintListRequest(orgSlug, slug)))
  const shared = useAtomValue(viewsFor(viewsRequest(orgSlug, slug)))
  const pins = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const running = Result.isSuccess(sprints)
    ? pickActiveSprint(sprints.value)?.id
    : undefined
  const layout = view === "board" ? "board" : "list"
  const live: LiveView | null =
    view === "description"
      ? null
      : groupId === null
        ? { opens: "backlog", layout, grouping, query }
        : groupId === running
          ? { opens: "current-sprint", layout, query }
          : null
  const ref = (groupId === null ? backlogMatch : sprintMatch)?.search.savedView
  const found =
    ref === undefined
      ? null
      : findSavedView(
          ref,
          Result.isSuccess(shared) ? shared.value : [],
          Result.isSuccess(pins) ? pins.value : [],
          slug
        )
  const saved =
    found !== null && live !== null && found.view.settings.opens === live.opens
      ? found
      : null
  const settings = live === null ? null : settingsOf(live)
  return {
    live,
    settings,
    saved,
    dirty:
      saved !== null &&
      settings !== null &&
      !sameSettings(saved.view.settings, settings),
    savable: saved === null && live !== null && !isDefaultView(live)
  }
}
