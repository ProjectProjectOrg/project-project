import type { DocId, DocSpaceRef, DocSummary, DocTree } from "@pp/shared"
import type * as DateTime from "effect/DateTime"

import { calendarDays } from "@/features/docs/lib/docRecency"
import { matchingDocs } from "@/features/docs/lib/docTree"

const DAYS_BACK = { today: 0, last7: 6, last30: 29 }

export type UpdatedWithin = keyof typeof DAYS_BACK

export type DocsFilter = Readonly<{
  spaces?: ReadonlyArray<DocSpaceRef["kind"]>
  projects?: ReadonlyArray<string>
  updated?: UpdatedWithin
  pinned?: true
}>

export const docsFilterCount = (filter: DocsFilter) =>
  Object.values(filter).filter((value) => value !== undefined).length

// Space and Project both say where a doc lives, so a doc in any chosen
// place passes; chosen projects narrow the Projects space down to them.
const inPlace = (
  space: DocSpaceRef,
  { spaces, projects }: Pick<DocsFilter, "spaces" | "projects">
) => {
  if (spaces === undefined && projects === undefined) return true
  return space.kind === "project" && projects !== undefined
    ? projects.includes(space.projectSlug)
    : (spaces ?? []).includes(space.kind)
}

export const filteredDocs = (
  docs: ReadonlyArray<DocSummary>,
  filter: DocsFilter,
  {
    now,
    pinnedIds,
    timeZone
  }: Readonly<{
    now: number
    pinnedIds: ReadonlySet<DocId>
    timeZone?: DateTime.TimeZone
  }>
) => {
  const since =
    filter.updated === undefined
      ? null
      : calendarDays(now, timeZone).startOf(DAYS_BACK[filter.updated])
  return docs.filter(
    (doc) =>
      inPlace(doc.space, filter) &&
      (since === null || (doc.updatedAt?.getTime() ?? 0) >= since) &&
      (filter.pinned === undefined || doc.pinned || pinnedIds.has(doc.id))
  )
}

export const searchedDocs = (
  tree: DocTree,
  query: string,
  textHits: ReadonlyArray<Readonly<{ id: DocId }>>
) => {
  const byTitle = new Set(matchingDocs(tree, query))
  const byText = new Set(textHits.map((hit) => hit.id))
  return tree.docs.filter((doc) => byTitle.has(doc) || byText.has(doc.id))
}
