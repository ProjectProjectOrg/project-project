import { DocId } from "@pp/shared"
import { createFileRoute } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Registry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { docFor, docRequest, roomSnapshot } from "@/features/docs/atoms/docs"
import { preloadDocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { DocPage } from "@/features/docs/components/DocPage"
import { docBeingCreated } from "@/features/docs/lib/createUntitledDoc"
import { m } from "@/paraglide/messages"

const decodeDocId = Schema.decodeUnknownSync(DocId)

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/$id"
)({
  component: DocPage,
  // Links preload on hover, and a preload is reused for 30 seconds: the room
  // snapshot is fetched again when the page opens, as fresh as the visit.
  preloadStaleTime: 0,
  // The page opens once the doc, the editor's code and the room's current
  // state are in, so the title and the body appear together and the body
  // can be typed in before the room connects.
  loader: async ({ context: { registry }, params, abortController }) => {
    const { orgSlug, slug } = params
    const id = decodeDocId(params.id)
    const signal = abortController.signal
    const doc = docFor(docRequest(orgSlug, slug, id))
    registry.mount(doc)()
    // A doc still being created has no room on the server yet; its editor
    // starts empty and joins the room once the doc exists.
    const creating = docBeingCreated(id) !== undefined
    const [, , room] = await Promise.all([
      preloadDocRoomEditor(),
      Effect.runPromiseExit(Registry.getResult(registry, doc), { signal }),
      creating
        ? null
        : Effect.runPromiseExit(
            Registry.getResult(registry, roomSnapshot(orgSlug, slug, id)),
            { signal }
          )
    ])
    return {
      room: room !== null && Exit.isSuccess(room) ? room.value : null,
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
