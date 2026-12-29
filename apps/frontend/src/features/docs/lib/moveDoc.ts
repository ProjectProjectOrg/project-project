import type { DocId, MoveOrgDocInput } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { fireMutation } from "@/api/viewMutation"
import {
  docsNotice,
  moveOrgDoc,
  orgDocsFor,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { descendantIds } from "@/features/docs/lib/docTree"
import { describeCause } from "@/lib/errorMessage"

export const moveDoc = async (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, id }: Readonly<{ orgSlug: string; id: DocId }>,
  to: MoveOrgDocInput
) => {
  const req = orgDocsRequest(orgSlug)
  const tree = registry.get(orgDocsFor(req))
  registry.set(docsNotice(req), null)
  const moved = await fireMutation(registry, moveOrgDoc({ req, id }), {
    to,
    subpages: Result.isSuccess(tree) ? descendantIds(tree.value, id) : []
  })
  if (Result.isFailure(moved))
    registry.set(docsNotice(req), describeCause(moved.cause))
}
