import type { DocSpaceSummary, DocSummary, DocTree } from "@pp/shared"
import { cn } from "@pp/ui/lib/utils"
import { ListHoverScope, listGridClassName } from "@pp/ui/list-row"
import { ListSectionBody, ListSectionHeader } from "@pp/ui/list-section"
import { SegmentedTabs } from "@pp/ui/segmented-tabs"
import * as Schema from "effect/Schema"
import { useState, type ReactNode } from "react"

import { DocRow } from "@/features/docs/components/DocRow"
import { DocTreeList } from "@/features/docs/components/docs-tree/DocTreeList"
import { DocSearch } from "@/features/docs/components/DocSearch"
import { DocsFilters } from "@/features/docs/components/DocsFilters"
import { DocsNoMatch } from "@/features/docs/components/DocsNoMatch"
import { useDocTextSearch } from "@/features/docs/hooks/useDocTextSearch"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { recentGroups, type Recency } from "@/features/docs/lib/docRecency"
import {
  docsFilterCount,
  filteredDocs,
  searchedDocs,
  type DocsFilter
} from "@/features/docs/lib/docsFilter"
import { docsIn, spaceKey } from "@/features/docs/lib/docSpaces"
import { searchScope, type DocsView } from "@/features/docs/lib/docsView"
import { ancestorsOf, withAncestors } from "@/features/docs/lib/docTree"
import {
  createLocalStorageStringCodec,
  useLocalStorageState
} from "@/hooks/useLocalStorageState"
import { m } from "@/paraglide/messages"

const DocsLayout = Schema.Literals(["recent", "tree"])

const layoutCodec = createLocalStorageStringCodec(DocsLayout)

const TEXT_SEARCH = { minLength: 2, limit: 50 }

const RECENCY_LABELS: Readonly<Record<Recency, () => string>> = {
  today: m.project_docs_home_today,
  yesterday: m.project_docs_home_yesterday,
  thisWeek: m.project_docs_home_this_week,
  earlier: m.project_docs_home_earlier
}

export function DocList({
  orgSlug,
  view,
  tree,
  spaces,
  cards,
  now
}: Readonly<{
  orgSlug: string
  view: DocsView
  tree: DocTree
  spaces: ReadonlyArray<DocSpaceSummary>
  cards: ReadonlyArray<DocSummary>
  now: number
}>) {
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<DocsFilter>({})
  const [layout, setLayout] = useLocalStorageState(
    "projectproject:docs-layout",
    layoutCodec,
    "recent"
  )
  const query = search.trim()
  const text = useDocTextSearch(orgSlug, query, {
    ...searchScope(view),
    ...TEXT_SEARCH
  })
  const filtered = docsFilterCount(filter) > 0
  const filtering = query !== "" || filtered
  const found = filteredDocs(searchedDocs(tree, query, text.hits), filter, {
    now,
    pinnedIds: new Set(cards.map((doc) => doc.id))
  })
  const asTree = view.kind === "projects" || layout === "tree"
  const shownTree = withAncestors(tree, found)
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <DocSearch value={search} onChange={setSearch} />
        <DocsFilters
          orgSlug={orgSlug}
          view={view}
          spaces={spaces}
          filter={filter}
          onChange={setFilter}
        />
        {view.kind === "projects" ? null : (
          <div className="ml-auto">
            <SegmentedTabs
              variant="inline"
              aria-label={m.project_docs_layout_label()}
              items={[
                { key: "recent", label: m.project_docs_layout_recent() },
                { key: "tree", label: m.project_docs_layout_tree() }
              ]}
              value={layout}
              onValueChange={setLayout}
            />
          </div>
        )}
      </div>
      {text.failed ? (
        <p role="alert" className="px-1 text-caption text-destructive">
          {m.project_docs_search_failed()}
        </p>
      ) : null}
      {filtering && found.length === 0 && !text.pending ? (
        <DocsNoMatch
          query={query}
          filtered={filtered}
          onClearSearch={() => setSearch("")}
          onClearFilters={() => setFilter({})}
        />
      ) : null}
      <ListHoverScope className="flex flex-col gap-1">
        {!asTree ? (
          <RecentDocs
            orgSlug={orgSlug}
            docs={found}
            tree={tree}
            showSpace={view.kind !== "space"}
            now={now}
          />
        ) : view.kind === "space" ? (
          spaces.map((space) => (
            <DocTreeList
              key={spaceKey(space)}
              orgSlug={orgSlug}
              space={space}
              docs={tree}
              shown={shownTree}
              filtering={filtering}
              canWrite={space.canWrite}
              now={now}
            />
          ))
        ) : (
          <SpaceTrees
            orgSlug={orgSlug}
            spaces={spaces}
            tree={tree}
            shown={shownTree}
            filtering={filtering}
            now={now}
          />
        )}
      </ListHoverScope>
    </section>
  )
}

function RecentDocs({
  orgSlug,
  docs,
  tree,
  showSpace,
  now
}: Readonly<{
  orgSlug: string
  docs: ReadonlyArray<DocSummary>
  tree: DocTree
  showSpace: boolean
  now: number
}>) {
  return recentGroups(docs, now).map((group) => (
    <DocSection
      key={group.key}
      label={RECENCY_LABELS[group.key]()}
      count={group.docs.length}
    >
      <div
        className={cn(
          listGridClassName,
          "[--list-icon:1.5rem] [--list-lead-gap:0.5rem] [--list-lead:0px] [--list-pad-start:5px]"
        )}
      >
        {group.docs.map((doc) => (
          <DocRow
            key={doc.id}
            orgSlug={orgSlug}
            doc={doc}
            parents={ancestorsOf(tree, doc.id)}
            now={now}
            showSpace={showSpace}
          />
        ))}
      </div>
    </DocSection>
  ))
}

function SpaceTrees({
  orgSlug,
  spaces,
  tree,
  shown,
  filtering,
  now
}: Readonly<{
  orgSlug: string
  spaces: ReadonlyArray<DocSpaceSummary>
  tree: DocTree
  shown: DocTree
  filtering: boolean
  now: number
}>) {
  const spaceView = useSpaceView(orgSlug)
  return spaces.map((space) => {
    const inSpace = docsIn(shown, space)
    if (inSpace.docs.length === 0) return null
    const { mark, label } = spaceView(space)
    return (
      <DocSection
        key={spaceKey(space)}
        icon={mark}
        label={label}
        count={inSpace.docs.length}
      >
        <DocTreeList
          orgSlug={orgSlug}
          space={space}
          docs={docsIn(tree, space)}
          shown={inSpace}
          filtering={filtering}
          canWrite={space.canWrite}
          now={now}
        />
      </DocSection>
    )
  })
}

function DocSection({
  icon = null,
  label,
  count,
  children
}: Readonly<{
  icon?: ReactNode
  label: string
  count: number
  children: ReactNode
}>) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    // No selection column: the header's chevron sits where the rows' icons
    // are, and its label where their titles start.
    <section
      className={cn(
        "flex flex-col [--list-lead-gap:0px] [--list-pad-start:calc(5px+0.5rem)]",
        icon === null ? "[--list-icon:0px]" : "[--list-icon:1.5rem]"
      )}
    >
      <ListSectionHeader
        icon={icon}
        label={label}
        count={count}
        countLabel={m.project_docs_home_pages({ count })}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        collapseLabel={m.project_docs_home_collapse({ label })}
      />
      <ListSectionBody collapsed={collapsed}>{children}</ListSectionBody>
    </section>
  )
}
