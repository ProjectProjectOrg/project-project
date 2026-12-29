import type { DocSpaceRef } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { orgDocFor, orgDocRequest } from "@/features/docs/atoms/docs"
import { docsLocation } from "@/features/docs/lib/docsPlace"

// The space on screen when the viewer can write there, or their own.
export const newDocSpace = (
  registry: AtomRegistry.AtomRegistry,
  orgSlug: string,
  pathname: string
) => {
  const personal: DocSpaceRef = { kind: "personal" }
  const at = docsLocation(pathname, orgSlug)
  if (at === null) return personal
  if (at.page === "general") return { kind: at.page } satisfies DocSpaceRef
  if (at.viewing === null) return personal
  const doc = registry.get(orgDocFor(orgDocRequest(orgSlug, at.viewing)))
  return Result.isSuccess(doc) && doc.value.canWrite
    ? doc.value.space
    : personal
}
