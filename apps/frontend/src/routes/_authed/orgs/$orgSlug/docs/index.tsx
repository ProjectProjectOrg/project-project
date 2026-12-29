import { createFileRoute } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { DocsHome } from "@/features/docs/components/DocsHome"
import type { DocsView } from "@/features/docs/lib/docsView"
import { loadDocsPage } from "@/features/docs/lib/loadDocsPage"
import { m } from "@/paraglide/messages"

const VIEW: DocsView = { kind: "home" }

export const Route = createFileRoute("/_authed/orgs/$orgSlug/docs/")({
  component: DocsRoute,
  loader: async ({ context: { registry }, params, abortController }) => {
    const { orgSlug } = params
    await loadDocsPage(registry, orgSlug, VIEW, abortController.signal)
    return {
      crumb: [
        Crumb.org({ orgSlug, to: `/orgs/${orgSlug}` }),
        Crumb.static({
          label: m.project_docs_title(),
          to: "/orgs/$orgSlug/docs",
          params: { orgSlug }
        })
      ]
    }
  }
})

function DocsRoute() {
  const { orgSlug } = Route.useParams()
  return <DocsHome orgSlug={orgSlug} view={VIEW} />
}
