import { DocId } from "@pp/shared"
import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { docFor, docRequest } from "@/features/docs/atoms/docs"
import { preloadDocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { DocPage } from "@/features/docs/components/DocPage"
import { m } from "@/paraglide/messages"

const decodeDocId = Schema.decodeUnknownSync(DocId)

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/$id"
)({
  component: DocPage,
  loader: ({ context: { registry }, params }) => {
    const { orgSlug, slug } = params
    const id = decodeDocId(params.id)
    void preloadDocRoomEditor()
    registry.mount(docFor(docRequest(orgSlug, slug, id)))()
    return {
      crumb: [
        Crumb.static({
          label: m.project_docs_title(),
          to: "/orgs/$orgSlug/projects/$slug/docs",
          params: { orgSlug, slug }
        }),
        Crumb.doc({ orgSlug, slug, id })
      ]
    }
  }
})
