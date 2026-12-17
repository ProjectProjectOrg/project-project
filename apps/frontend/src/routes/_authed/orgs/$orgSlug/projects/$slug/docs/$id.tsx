import { DocId } from "@pp/shared"
import { createFileRoute } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"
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
  // The page opens once the doc and the editor's code are in, so the title
  // and the body appear together instead of the body landing a beat later.
  loader: async ({ context: { registry }, params, abortController }) => {
    const { orgSlug, slug } = params
    const id = decodeDocId(params.id)
    const doc = docFor(docRequest(orgSlug, slug, id))
    registry.mount(doc)()
    await Promise.all([
      preloadDocRoomEditor(),
      Effect.runPromiseExit(Registry.getResult(registry, doc), {
        signal: abortController.signal
      })
    ])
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
