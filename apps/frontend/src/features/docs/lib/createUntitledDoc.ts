import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { fireMutation } from "@/api/viewMutation"
import { createDoc, docsFor, docsRequest } from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { freeDocPath } from "@/features/docs/lib/docTree"
import { pendingDocId } from "@/features/docs/lib/pendingDocId"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export type NewDocTarget = Readonly<{
  orgSlug: string
  slug: string
  folder: string | null
}>

export const createUntitledDoc = async (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug, folder }: NewDocTarget,
  navigate: (to: string) => void
) => {
  const req = docsRequest(orgSlug, slug)
  const tree = await Effect.runPromiseExit(
    AtomRegistry.getResult(registry, docsFor(req))
  )
  if (Exit.isFailure(tree)) return describeCause(tree.cause)
  const path = freeDocPath(tree.value, folder, m.project_docs_untitled())
  if (path === null) return m.project_docs_name_invalid()
  const created = await fireMutation(registry, createDoc(req), {
    payload: { path, content: "" },
    prediction: { id: pendingDocId() }
  })
  if (!Result.isSuccess(created))
    return Result.isFailure(created) ? describeCause(created.cause) : null
  registry.set(focusDocTitle, created.value.id)
  navigate(`/orgs/${orgSlug}/projects/${slug}/docs/${created.value.id}`)
  return null
}
