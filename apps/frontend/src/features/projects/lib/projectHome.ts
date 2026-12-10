import { pickActiveSprint, type Group } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Registry from "effect/reactivity/AtomRegistry"

import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import type { BacklogSearch } from "@/features/tickets/lib/ticketSearch"

type ProjectParams = Readonly<{ orgSlug: string; slug: string }>

export function projectHomeTarget(
  params: ProjectParams,
  search: typeof BacklogSearch.Type,
  sprints: ReadonlyArray<Group> | null
) {
  const active =
    Object.keys(search).length === 0 && sprints !== null
      ? pickActiveSprint(sprints)
      : null
  if (active === null)
    return {
      to: "/orgs/$orgSlug/projects/$slug/backlog",
      params: { orgSlug: params.orgSlug, slug: params.slug },
      search
    } as const
  return {
    to: "/orgs/$orgSlug/projects/$slug/sprints/$groupId",
    params: { orgSlug: params.orgSlug, slug: params.slug, groupId: active.id }
  } as const
}

export async function projectHomeRedirect(
  registry: Registry.AtomRegistry,
  params: ProjectParams,
  search: typeof BacklogSearch.Type
) {
  if (Object.keys(search).length > 0)
    return projectHomeTarget(params, search, null)
  const sprints = await Effect.runPromiseExit(
    Registry.getResult(
      registry,
      sprintList(sprintListRequest(params.orgSlug, params.slug))
    )
  )
  return projectHomeTarget(
    params,
    search,
    Exit.isSuccess(sprints) ? sprints.value : null
  )
}
