import { createFileRoute } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { DocsHome } from "@/features/docs/components/DocsHome"
import { projectDocsView } from "@/features/docs/lib/docsView"
import { loadDocsPage } from "@/features/docs/lib/loadDocsPage"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/"
)({
  component: ProjectDocsRoute,
  loader: async ({ context: { registry }, params, abortController }) => {
    const { orgSlug, slug } = params
    await loadDocsPage(
      registry,
      orgSlug,
      projectDocsView(slug),
      abortController.signal
    )
    return { crumb: Crumb.static({ label: m.project_docs_title() }) }
  }
})

function ProjectDocsRoute() {
  const { orgSlug, slug } = Route.useParams()
  return <DocsHome orgSlug={orgSlug} view={projectDocsView(slug)} />
}
