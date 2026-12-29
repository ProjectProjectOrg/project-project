import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Registry from "effect/reactivity/AtomRegistry"

import {
  docSpacesFor,
  docSpacesRequest,
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import {
  cardDocs,
  cardLimit,
  type DocsView
} from "@/features/docs/lib/docsView"
import { loadMarkdown } from "@/features/editor/components/Markdown"
import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"

// The page opens with the pinned cards' bodies already in (each pinned
// doc and the Markdown renderer), so a card never shows its title first
// and its body a frame later.
export const loadDocsPage = async (
  registry: Registry.AtomRegistry,
  orgSlug: string,
  view: DocsView,
  signal: AbortSignal
) => {
  const docs = orgDocsFor(orgDocsRequest(orgSlug))
  const pins = pinsFor(pinsRequest(orgSlug))
  registry.mount(docSpacesFor(docSpacesRequest(orgSlug)))()
  registry.mount(docs)()
  registry.mount(pins)()
  const [tree, mine] = await Promise.all([
    Effect.runPromiseExit(Registry.getResult(registry, docs), { signal }),
    Effect.runPromiseExit(Registry.getResult(registry, pins), { signal }),
    loadMarkdown()
  ])
  if (!Exit.isSuccess(tree)) return
  const cards = cardDocs(
    tree.value,
    view,
    Exit.isSuccess(mine) ? mine.value : []
  )
  await Promise.all(
    cards.slice(0, cardLimit(view)).map((doc) => {
      const detail = orgDocFor(orgDocRequest(orgSlug, doc.id))
      registry.mount(detail)()
      return Effect.runPromiseExit(Registry.getResult(registry, detail), {
        signal
      })
    })
  )
}
