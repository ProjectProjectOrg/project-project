import { useAtomValue } from "@effect/atom-react"
import type { DocSummary } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"

import { orgDocsFor, orgDocsRequest } from "@/features/docs/atoms/docs"

export function usePlacedDoc(orgSlug: string, opened: DocSummary) {
  const tree = useAtomValue(orgDocsFor(orgDocsRequest(orgSlug)))
  return (
    (Result.isSuccess(tree)
      ? tree.value.docs.find((doc) => doc.id === opened.id)
      : undefined) ?? opened
  )
}
