import { useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"

import { docSpacesFor, docSpacesRequest } from "@/features/docs/atoms/docs"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { orderedSpaces, writableSpaces } from "@/features/docs/lib/docSpaces"

export function useWritableSpaces(orgSlug: string) {
  const spaces = useAtomValue(docSpacesFor(docSpacesRequest(orgSlug)))
  const spaceView = useSpaceView(orgSlug)
  return Result.isSuccess(spaces)
    ? orderedSpaces(
        writableSpaces(spaces.value),
        (space) => spaceView(space).label
      )
    : []
}
