import { createFileRoute, redirect } from "@tanstack/react-router"

import { docLink } from "@/features/docs/lib/docLink"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/$id"
)({
  beforeLoad: ({ params: { orgSlug, slug, id }, location }) => {
    throw redirect({
      ...docLink(orgSlug, id, slug),
      hash: location.hash,
      replace: true
    })
  }
})
