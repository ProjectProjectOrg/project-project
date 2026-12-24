import { useAtomValue } from "@effect/atom-react"
import { pickActiveSprint } from "@pp/shared"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import {
  SprintCountdown,
  sprintCountdown
} from "@/features/sprints/lib/sprintDates"
import { countdownLabel } from "@/features/sprints/lib/sprintPresentation"
import { m } from "@/paraglide/messages"

import { SprintStateIcon } from "./SprintChip"

export function ActiveSprintLine() {
  const { orgSlug, slug } = useProjectRoute()
  const req = sprintListRequest(orgSlug, slug)
  const list = useAtomValue(sprintList(req))
  const sprints = Result.isSuccess(list) ? list.value : []
  const active = pickActiveSprint(sprints)

  if (!active) {
    return (
      <p className="truncate text-caption text-muted-foreground tabular-nums">
        /{slug}
      </p>
    )
  }
  const countdown = sprintCountdown(active)
  const summary = SprintCountdown.$is("noEnd")(countdown)
    ? active.name
    : m.project_header_active_sprint_status({
        name: active.name,
        status: countdownLabel(countdown)
      })

  return (
    <Link
      to="/orgs/$orgSlug/projects/$slug/sprints/$groupId"
      params={{ orgSlug, slug, groupId: active.id }}
      className="-mx-1 inline-flex min-w-0 items-center gap-1.5 rounded px-1 text-caption text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
    >
      <SprintStateIcon sprint={active} size="xs" />
      <span className="truncate tabular-nums">{summary}</span>
    </Link>
  )
}
