import { useRouter, type AnyRoute } from "@tanstack/react-router"
import { useEffect } from "react"

import { loadMarkdown } from "@/features/editor/components/Markdown"

const FALLBACK_DELAY_MS = 1500

const CORE_ROUTES = [
  "/_authed/orgs/$orgSlug/projects/",
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/backlog",
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/sprints/",
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/sprints/$groupId",
  "/_authed/orgs/$orgSlug/projects/$slug/tickets/$id",
  "/_authed/orgs/$orgSlug/inbox"
] as const

export function usePreloadRouteCode() {
  const router = useRouter()
  useEffect(() => {
    const preload = () => {
      void loadMarkdown()
      const routes = new Set<AnyRoute>()
      for (const id of CORE_ROUTES) {
        let route: AnyRoute | undefined = router.routesById[id]
        while (route !== undefined && !routes.has(route)) {
          routes.add(route)
          route = route.isRoot ? undefined : route.parentRoute
        }
      }
      for (const route of routes) void router.loadRouteChunk(route)
    }
    if (typeof requestIdleCallback === "undefined") {
      const timer = window.setTimeout(preload, FALLBACK_DELAY_MS)
      return () => window.clearTimeout(timer)
    }
    const idle = requestIdleCallback(preload, { timeout: FALLBACK_DELAY_MS })
    return () => cancelIdleCallback(idle)
  }, [router])
}
