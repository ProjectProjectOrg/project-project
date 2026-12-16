import { useAtomValue } from "@effect/atom-react"
import type { DocTextHit } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { useDebouncedValue } from "@tanstack/react-pacer"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import type { CommandFrameItem } from "@/features/command-menu/components/CommandFrame"
import type { CommandContext } from "@/features/command-menu/lib/commands"
import { scoreSearch } from "@/features/command-menu/lib/searchScore"
import {
  docsFor,
  docsRequest,
  docTextSearch,
  idleDocs,
  idleDocTextSearch
} from "@/features/docs/atoms/docs"
import { m } from "@/paraglide/messages"

type DocTarget = Readonly<{
  id: string
  title: string
  match?: DocTextHit["match"]
  score?: number
}>

type ShownText = Readonly<{
  scope: string
  query: string
  hits: ReadonlyArray<DocTextHit>
}>

const NO_TEXT: ShownText = { scope: "", query: "", hits: [] }
const TITLE_LIMIT = 10
const PROJECT_BONUS = 20
const TEXT_SEARCH_MIN = 3
const TEXT_SEARCH_WAIT_MS = 150
const TITLE_RANK = 55
const CONTENT_RANK = 32

const related = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

const rankOf = (target: DocTarget) =>
  target.score ??
  (target.match?.where === "content" ? CONTENT_RANK : TITLE_RANK)

function useDocCommandSearch(
  { orgSlug, projectSlug }: CommandContext,
  search: string
) {
  const query = search.trim()
  const scope = `${orgSlug}/${projectSlug}`
  const inProject = projectSlug !== null && query !== ""
  const [debounced] = useDebouncedValue(query, { wait: TEXT_SEARCH_WAIT_MS })
  const textSearch =
    inProject &&
    query.length >= TEXT_SEARCH_MIN &&
    debounced.length >= TEXT_SEARCH_MIN
  const treeResult = useAtomValue(
    inProject ? docsFor(docsRequest(orgSlug, projectSlug)) : idleDocs
  )
  const textResult = useAtomValue(
    textSearch
      ? docTextSearch({
          params: { orgSlug, slug: projectSlug },
          q: debounced
        })
      : idleDocTextSearch
  )
  const [shownText, setShownText] = useState<ShownText>(NO_TEXT)
  if (
    textSearch &&
    Result.isSuccess(textResult) &&
    shownText.hits !== textResult.value
  ) {
    setShownText({ scope, query: debounced, hits: textResult.value })
  }
  if (!inProject) return []

  const titles = (Result.isSuccess(treeResult) ? treeResult.value.docs : [])
    .flatMap((doc) => {
      const score = scoreSearch({ label: doc.title }, query)
      return score === null
        ? []
        : [{ id: doc.id, title: doc.title, score: score + PROJECT_BONUS }]
    })
    .toSorted((a, b) => b.score - a.score)
    .slice(0, TITLE_LIMIT)
  const text =
    query.length >= TEXT_SEARCH_MIN &&
    shownText.scope === scope &&
    related(query, shownText.query)
      ? shownText.hits
      : []
  const best = new Map<string, DocTarget>()
  for (const target of [...titles, ...text]) {
    const held = best.get(target.id)
    if (held === undefined || rankOf(target) > rankOf(held))
      best.set(target.id, target)
  }
  return [...best.values()]
}

const docItem = (target: DocTarget) =>
  ({
    value: `open-doc:${target.id}`,
    label: target.title,
    icon: FileText,
    detail:
      target.match?.where === "content"
        ? {
            text: target.match.snippet.text,
            ranges: target.match.snippet.ranges
          }
        : undefined,
    rank: rankOf(target),
    group: m.chrome_command_menu_group_results(),
    searchOnly: true,
    prefiltered: true,
    enterLabel: m.project_docs_command_open()
  }) satisfies CommandFrameItem

export function useDocCommandItems(context: CommandContext, search: string) {
  return useDocCommandSearch(context, search).map((target) => ({
    item: docItem(target),
    to: `/orgs/${context.orgSlug}/projects/${context.projectSlug}/docs/${target.id}`
  }))
}
