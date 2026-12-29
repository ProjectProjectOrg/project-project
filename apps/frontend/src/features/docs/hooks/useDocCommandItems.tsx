import { useAtomValue } from "@effect/atom-react"
import type { DocSpaceRef, DocTextHit } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { useDebouncedValue } from "@tanstack/react-pacer"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import type { CommandFrameItem } from "@/features/command-menu/components/CommandFrame"
import type { CommandContext } from "@/features/command-menu/lib/commands"
import { scoreSearch } from "@/features/command-menu/lib/searchScore"
import {
  idleDocs,
  idleDocTextSearch,
  orgDocsFor,
  orgDocsRequest,
  orgDocTextSearch
} from "@/features/docs/atoms/docs"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docPath, docSearch } from "@/features/docs/lib/docLink"
import { projectOf } from "@/features/docs/lib/docSpaces"
import { m } from "@/paraglide/messages"

type DocTarget = Readonly<{
  id: string
  title: string
  space: DocSpaceRef
  match?: DocTextHit["match"]
  score?: number
}>

type ShownText = Readonly<{
  orgSlug: string
  query: string
  hits: ReadonlyArray<DocTextHit>
}>

const NO_TEXT: ShownText = { orgSlug: "", query: "", hits: [] }
const TITLE_LIMIT = 10
const PROJECT_BONUS = 20
const TEXT_SEARCH_MIN = 3
const TEXT_SEARCH_WAIT_MS = 150
const TITLE_RANK = 55
const CONTENT_RANK = 32

const related = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

const rankIn = (projectSlug: string | null) => (target: DocTarget) =>
  (target.score ??
    (target.match?.where === "content" ? CONTENT_RANK : TITLE_RANK)) +
  (projectSlug !== null && projectOf(target.space) === projectSlug
    ? PROJECT_BONUS
    : 0)

function useDocCommandSearch(
  { orgSlug, projectSlug }: CommandContext,
  search: string
) {
  const query = search.trim()
  const rankOf = rankIn(projectSlug)
  const [debounced] = useDebouncedValue(query, { wait: TEXT_SEARCH_WAIT_MS })
  const textSearch =
    query.length >= TEXT_SEARCH_MIN && debounced.length >= TEXT_SEARCH_MIN
  const treeResult = useAtomValue(
    query === "" ? idleDocs : orgDocsFor(orgDocsRequest(orgSlug))
  )
  const textResult = useAtomValue(
    textSearch
      ? orgDocTextSearch({ params: { orgSlug }, q: debounced })
      : idleDocTextSearch
  )
  const [shownText, setShownText] = useState<ShownText>(NO_TEXT)
  if (
    textSearch &&
    Result.isSuccess(textResult) &&
    shownText.hits !== textResult.value
  ) {
    setShownText({ orgSlug, query: debounced, hits: textResult.value })
  }
  if (query === "") return []

  const titles = (Result.isSuccess(treeResult) ? treeResult.value.docs : [])
    .flatMap((doc) => {
      const score = scoreSearch({ label: doc.title }, query)
      return score === null
        ? []
        : [{ id: doc.id, title: doc.title, space: doc.space, score }]
    })
    .toSorted((a, b) => rankOf(b) - rankOf(a))
    .slice(0, TITLE_LIMIT)
  const text =
    query.length >= TEXT_SEARCH_MIN &&
    shownText.orgSlug === orgSlug &&
    related(query, shownText.query)
      ? shownText.hits
      : []
  const best = new Map<string, DocTarget>()
  for (const target of [...titles, ...text]) {
    const held = best.get(target.id)
    if (held === undefined || rankOf(target) > rankOf(held))
      best.set(target.id, target)
  }
  return [...best.values()].map((target) => ({
    ...target,
    rank: rankOf(target)
  }))
}

const docItem = (
  target: DocTarget & Readonly<{ rank: number }>,
  { mark, label }: ReturnType<ReturnType<typeof useSpaceView>>
) =>
  ({
    value: `open-doc:${target.id}`,
    label: target.title,
    icon: FileText,
    aside: (
      <span className="flex max-w-40 shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
        {mark}
        <span className="truncate">{label}</span>
      </span>
    ),
    detail:
      target.match?.where === "content"
        ? {
            text: target.match.snippet.text,
            ranges: target.match.snippet.ranges
          }
        : undefined,
    rank: target.rank,
    group: m.chrome_command_menu_group_results(),
    searchOnly: true,
    prefiltered: true,
    enterLabel: m.project_docs_command_open()
  }) satisfies CommandFrameItem

export function useDocCommandItems(context: CommandContext, search: string) {
  const spaceView = useSpaceView(context.orgSlug)
  return useDocCommandSearch(context, search).map((target) => ({
    item: docItem(target, spaceView(target.space)),
    target: {
      to: docPath(context.orgSlug, target.id),
      search: docSearch(
        projectOf(target.space) === context.projectSlug
          ? context.projectSlug
          : null
      )
    }
  }))
}
