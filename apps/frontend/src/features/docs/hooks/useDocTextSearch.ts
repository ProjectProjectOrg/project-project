import { useAtomValue } from "@effect/atom-react"
import type { DocTextHit, OrgDocsSearchQuery } from "@pp/shared"
import { useDebouncedValue } from "@tanstack/react-pacer"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { idleDocTextSearch, orgDocTextSearch } from "@/features/docs/atoms/docs"

type ShownText = Readonly<{
  orgSlug: string
  query: string
  hits: ReadonlyArray<DocTextHit>
}>

const NO_TEXT: ShownText = { orgSlug: "", query: "", hits: [] }
const TEXT_SEARCH_WAIT_MS = 150

const related = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

// While a longer or shorter version of the query loads, the hits of the
// last one stay, so results don't blink on every key.
export function useDocTextSearch(
  orgSlug: string,
  query: string,
  {
    minLength,
    ...scope
  }: Readonly<{ minLength: number }> & Omit<OrgDocsSearchQuery, "q">
) {
  const [debounced] = useDebouncedValue(query, { wait: TEXT_SEARCH_WAIT_MS })
  const enabled = query.length >= minLength
  const searching = enabled && debounced.length >= minLength
  const result = useAtomValue(
    searching
      ? orgDocTextSearch({
          params: { orgSlug },
          query: { ...scope, q: debounced }
        })
      : idleDocTextSearch
  )
  const [shown, setShown] = useState<ShownText>(NO_TEXT)
  if (searching && Result.isSuccess(result) && shown.hits !== result.value)
    setShown({ orgSlug, query: debounced, hits: result.value })
  const known =
    enabled && shown.orgSlug === orgSlug && related(query, shown.query)
  const failed = searching && Result.isFailure(result) && !result.waiting
  return {
    hits: known ? shown.hits : [],
    pending: enabled && !known && !failed,
    failed
  }
}
