import type { ViewSettings } from "@pp/shared"
import { useNavigate } from "@tanstack/react-router"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { viewTarget } from "@/features/views/lib/savedViews"

export function useOpenView() {
  const { orgSlug, slug } = useProjectRoute()
  const navigate = useNavigate()
  return (
    settings: ViewSettings,
    ref: string,
    { replace = false }: Readonly<{ replace?: boolean }> = {}
  ) => {
    const target = viewTarget(settings, ref)
    return target.page === "backlog"
      ? navigate({
          to: "/orgs/$orgSlug/projects/$slug/backlog",
          params: { orgSlug, slug },
          search: target.search,
          replace
        })
      : navigate({
          to: "/orgs/$orgSlug/projects/$slug/sprints/current",
          params: { orgSlug, slug },
          search: target.search,
          replace
        })
  }
}
