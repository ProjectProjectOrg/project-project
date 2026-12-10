import type { ViewSettings } from "@pp/shared"
import { Link } from "@tanstack/react-router"

import { viewTarget } from "@/features/views/lib/savedViews"

export function viewLink(
  params: Readonly<{ orgSlug: string; slug: string }>,
  settings: ViewSettings,
  ref: string
) {
  const target = viewTarget(settings, ref)
  return target.page === "backlog" ? (
    <Link
      activeOptions={{ exact: true, includeSearch: false }}
      to="/orgs/$orgSlug/projects/$slug/backlog"
      params={params}
      search={target.search}
    />
  ) : (
    <Link
      activeOptions={{ exact: true, includeSearch: false }}
      to="/orgs/$orgSlug/projects/$slug/sprints/current"
      params={params}
      search={target.search}
    />
  )
}
