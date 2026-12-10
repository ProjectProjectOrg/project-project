import { RegistryContext } from "@effect/atom-react"
import { pickActiveSprint } from "@pp/shared"
import { useRouter } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { use, useEffect } from "react"

import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { readViewPreference } from "@/hooks/useViewPreference"

const WARM_DELAY_MS = 1000

export function useWarmProjectViews(orgSlug: string, slug: string) {
  const router = useRouter()
  const registry = use(RegistryContext)

  useEffect(() => {
    const warm = () => {
      const params = { orgSlug, slug }
      void router.preloadRoute({
        to: "/orgs/$orgSlug/projects/$slug/sprints",
        params
      })
      void router.preloadRoute({
        to: "/orgs/$orgSlug/projects/$slug/backlog",
        params,
        search: {
          view:
            readViewPreference(orgSlug, slug, "backlog") === "board"
              ? "list"
              : "board"
        }
      })
      const sprints = registry.get(sprintList(sprintListRequest(orgSlug, slug)))
      const active = Result.isSuccess(sprints)
        ? pickActiveSprint(sprints.value)
        : null
      if (active !== null)
        void router.preloadRoute({
          to: "/orgs/$orgSlug/projects/$slug/sprints/$groupId",
          params: { ...params, groupId: active.id }
        })
    }
    let idle: number | undefined
    const timer = window.setTimeout(() => {
      if (typeof requestIdleCallback === "undefined") warm()
      else idle = requestIdleCallback(warm)
    }, WARM_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      if (idle !== undefined) cancelIdleCallback(idle)
    }
  }, [router, registry, orgSlug, slug])
}
