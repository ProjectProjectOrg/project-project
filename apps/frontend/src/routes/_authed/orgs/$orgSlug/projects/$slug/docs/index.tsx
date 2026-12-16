import { createFileRoute } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { DocsHome } from "@/features/docs/components/DocsHome"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/"
)({
  component: DocsHome,
  loader: () => ({
    crumb: Crumb.static({ label: m.project_docs_title() })
  })
})
