import type { DocId } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { fireMutation } from "@/api/viewMutation"
import { currentUserId } from "@/features/auth/atoms/auth"
import {
  createDoc,
  docFor,
  docRequest,
  docsFor,
  docsNotice,
  docsRequest,
  seedDoc
} from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { newDocId } from "@/features/docs/lib/newDocId"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export type NewDocTarget = Readonly<{
  orgSlug: string
  slug: string
  parentId: DocId | null
}>

const creating = new Map<DocId, Promise<boolean>>()

// Settles once the server has the doc: true when it was created, false when
// creating it failed. Undefined for a doc that isn't being created.
export const docBeingCreated = (id: DocId) => creating.get(id)

// The new doc shows in the tree and its page opens straight away, under an
// id the client picks; the server is told in the background.
export const createUntitledDoc = async (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug, parentId }: NewDocTarget,
  navigate: (to: string) => unknown
) => {
  const req = docsRequest(orgSlug, slug)
  const id = newDocId()
  const input = { parentId, title: m.project_docs_untitled(), content: "" }
  const from = window.location.pathname + window.location.search
  const docPath = `/orgs/${orgSlug}/projects/${slug}/docs/${id}`
  const now = DateTime.toDateUtc(DateTime.nowUnsafe())
  registry.set(docsNotice(req), null)
  seedDoc(registry, docRequest(orgSlug, slug, id), {
    ...input,
    id,
    pinned: false,
    createdBy: registry.get(currentUserId) ?? null,
    createdAt: now,
    updatedAt: now
  })
  const pending = fireMutation(registry, createDoc({ req, id }), input)
  creating.set(id, pending.then(Result.isSuccess))
  registry.set(focusDocTitle, id)
  navigate(docPath)
  const created = await pending
  creating.delete(id)
  if (Result.isSuccess(created)) {
    if (!Result.isSuccess(registry.get(docsFor(req))))
      registry.refresh(docsFor(req))
    return
  }
  if (registry.get(focusDocTitle) === id) registry.set(focusDocTitle, null)
  if (window.location.pathname === docPath) await navigate(from)
  registry.refresh(docFor(docRequest(orgSlug, slug, id)))
  registry.set(
    docsNotice(req),
    Result.isFailure(created) ? describeCause(created.cause) : null
  )
}
