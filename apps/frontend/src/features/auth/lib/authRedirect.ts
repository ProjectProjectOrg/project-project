import { isInstancePath } from "@/components/shell/sidebar/sidebarRoute"

type AuthedRouteRedirect =
  | { to: "/welcome" }
  | { to: "/orgs/$orgSlug"; params: { orgSlug: string } }

export function authedRouteRedirect(
  pathname: string,
  activeOrgSlug: string | null
) {
  // Server admin needs no org: an admin may belong to none.
  if (!activeOrgSlug)
    return isInstancePath(pathname)
      ? null
      : ({ to: "/welcome" } satisfies AuthedRouteRedirect)

  if (pathname !== "/") return null

  return {
    to: "/orgs/$orgSlug",
    params: { orgSlug: activeOrgSlug }
  } satisfies AuthedRouteRedirect
}
