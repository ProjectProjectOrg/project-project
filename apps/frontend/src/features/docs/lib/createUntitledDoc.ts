import type { DocId, DocSpaceRef } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { fireMutation } from "@/api/viewMutation"
import { currentUserId } from "@/features/auth/atoms/auth"
import {
  createOrgDoc,
  docsNotice,
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest,
  seedDoc
} from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { docPath, docSearch, type DocSearch } from "@/features/docs/lib/docLink"
import { spaceInput, spaceOfInput } from "@/features/docs/lib/docSpaces"
import { newDocId } from "@/features/docs/lib/newDocId"
import { describeCause } from "@/lib/errorMessage"
import { parseSearch } from "@/lib/searchParams"
import { m } from "@/paraglide/messages"

export type NewDocTarget = Readonly<{
  orgSlug: string
  space: DocSpaceRef
  parentId: DocId | null
  project: string | null
}>

const creating = new Map<DocId, Promise<boolean>>()

// Settles once the server has the doc: true when it was created, false when
// creating it failed. Undefined for a doc that isn't being created.
export const docBeingCreated = (id: DocId) => creating.get(id)

// The new doc shows in the tree and its page opens straight away, under an
// id the client picks; the server is told in the background.
export const createUntitledDoc = async (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, space, parentId, project }: NewDocTarget,
  navigate: (
    to: string,
    search: DocSearch | ReturnType<typeof parseSearch>
  ) => void | Promise<void>
) => {
  const req = orgDocsRequest(orgSlug)
  const id = newDocId()
  const page = { parentId, title: m.project_docs_untitled(), content: "" }
  const from = {
    pathname: window.location.pathname,
    search: parseSearch(window.location.search)
  }
  const now = DateTime.toDateUtc(DateTime.nowUnsafe())
  const input = { ...page, ...spaceInput(space) }
  registry.set(docsNotice(req), null)
  seedDoc(registry, orgDocRequest(orgSlug, id), {
    ...page,
    id,
    pinned: false,
    space: spaceOfInput(input),
    canWrite: true,
    createdBy: registry.get(currentUserId) ?? null,
    createdAt: now,
    updatedAt: now
  })
  const pending = fireMutation(registry, createOrgDoc({ req, id }), input)
  creating.set(id, pending.then(Result.isSuccess))
  registry.set(focusDocTitle, id)
  void navigate(docPath(orgSlug, id), docSearch(project))
  const created = await pending
  creating.delete(id)
  if (Result.isSuccess(created)) {
    if (!Result.isSuccess(registry.get(orgDocsFor(req))))
      registry.refresh(orgDocsFor(req))
    return
  }
  if (registry.get(focusDocTitle) === id) registry.set(focusDocTitle, null)
  if (window.location.pathname === docPath(orgSlug, id))
    await navigate(from.pathname, from.search)
  registry.refresh(orgDocFor(orgDocRequest(orgSlug, id)))
  registry.set(
    docsNotice(req),
    Result.isFailure(created) ? describeCause(created.cause) : null
  )
}
