import type { DocId } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { fireMutation } from "@/api/viewMutation"
import { createDoc, docsFor, docsRequest } from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { pendingDocId } from "@/features/docs/lib/pendingDocId"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export type NewDocTarget = Readonly<{
  orgSlug: string
  slug: string
  parentId: DocId | null
}>

export const createUntitledDoc = async (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug, parentId }: NewDocTarget,
  navigate: (to: string) => void
) => {
  const req = docsRequest(orgSlug, slug)
  const created = await fireMutation(registry, createDoc(req), {
    payload: { parentId, title: m.project_docs_untitled(), content: "" },
    prediction: { id: pendingDocId() }
  })
  if (!Result.isSuccess(created))
    return Result.isFailure(created) ? describeCause(created.cause) : null
  if (!Result.isSuccess(registry.get(docsFor(req))))
    registry.refresh(docsFor(req))
  registry.set(focusDocTitle, created.value.id)
  navigate(`/orgs/${orgSlug}/projects/${slug}/docs/${created.value.id}`)
  return null
}
