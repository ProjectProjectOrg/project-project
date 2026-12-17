import { createFileRoute } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Registry from "effect/reactivity/AtomRegistry"

import { Crumb } from "@/components/shell/crumb"
import {
  docFor,
  docRequest,
  docsFor,
  docsRequest
} from "@/features/docs/atoms/docs"
import { DocsHome } from "@/features/docs/components/DocsHome"
import { loadMarkdown } from "@/features/editor/components/Markdown"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/docs/"
)({
  component: DocsHome,
  // The page opens with the pinned cards' bodies already in (each pinned
  // doc and the Markdown renderer), so a card never shows its title first
  // and its body a frame later.
  loader: async ({ context: { registry }, params, abortController }) => {
    const { orgSlug, slug } = params
    const signal = abortController.signal
    const docs = docsFor(docsRequest(orgSlug, slug))
    registry.mount(docs)()
    const [tree] = await Promise.all([
      Effect.runPromiseExit(Registry.getResult(registry, docs), { signal }),
      loadMarkdown()
    ])
    const pinned = Exit.isSuccess(tree)
      ? tree.value.docs.filter((doc) => doc.pinned)
      : []
    await Promise.all(
      pinned.map((doc) => {
        const detail = docFor(docRequest(orgSlug, slug, doc.id))
        registry.mount(detail)()
        return Effect.runPromiseExit(Registry.getResult(registry, detail), {
          signal
        })
      })
    )
    return { crumb: Crumb.static({ label: m.project_docs_title() }) }
  }
})
