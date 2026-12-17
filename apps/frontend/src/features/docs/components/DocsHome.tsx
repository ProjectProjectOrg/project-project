import { useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import type { DocSummary, DocTree } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { Button } from "@pp/ui/button"
import { FilePlus2, FileText, Search, X } from "@pp/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { ItemLink } from "@pp/ui/item-link"
import {
  ListHoverScope,
  ListRow,
  ListRowTitle,
  listGridClassName
} from "@pp/ui/list-row"
import { ListSectionBody, ListSectionHeader } from "@pp/ui/list-section"
import { Link } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { PageContainer, PageHeader } from "@/components/shell/Page"
import {
  docFor,
  docRequest,
  docsFor,
  docsRequest
} from "@/features/docs/atoms/docs"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { ancestorsOf, childrenOf } from "@/features/docs/lib/docTree"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { useProjectActor } from "@/hooks/useActor"
import { formatRelative, useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

const DAY = 24 * 60 * 60 * 1000

const noDocs: DocTree = { docs: [] }

const startOfDay = (now: number) =>
  DateTime.toEpochMillis(
    DateTime.startOf(
      DateTime.makeZonedUnsafe(now, { timeZone: DateTime.zoneMakeLocal() }),
      "day"
    )
  )

const recency = (doc: DocSummary, now: number) => {
  const at = doc.updatedAt?.getTime()
  const today = startOfDay(now)
  if (at === undefined) return "earlier"
  if (at >= today) return "today"
  if (at >= today - DAY) return "yesterday"
  if (at >= today - 6 * DAY) return "thisWeek"
  return "earlier"
}

const groups = [
  { key: "today", label: () => m.project_docs_home_today() },
  { key: "yesterday", label: () => m.project_docs_home_yesterday() },
  { key: "thisWeek", label: () => m.project_docs_home_this_week() },
  { key: "earlier", label: () => m.project_docs_home_earlier() }
] as const

const newestFirst = (a: DocSummary, b: DocSummary) =>
  (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0) ||
  a.title.localeCompare(b.title)

const excerpt = (content: string) =>
  content
    .split("\n")
    .map((line) => line.replace(/^\s*(#+|[-*>]|\d+\.)\s*/u, "").trim())
    .filter((line) => line.length > 0)
    .join(" ")
    .replace(/[*_`~[\]]/gu, "")

export function DocsHome() {
  const { orgSlug, slug } = useProjectRoute()
  const result = useAtomValue(docsFor(docsRequest(orgSlug, slug)))
  const canWrite = ProjectPolicy.canWriteDocs(useProjectActor())
  const createDoc = useCreateDoc()
  const [failure, setFailure] = useState<string | null>(null)
  const tree = Result.isSuccess(result) ? result.value : noDocs
  const empty = Result.isSuccess(result) && tree.docs.length === 0
  const pinned = tree.docs
    .filter((doc) => doc.pinned)
    .toSorted((a, b) => a.title.localeCompare(b.title))
  return (
    <PageContainer width="focused">
      <PageHeader className="flex-row items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-bold">{m.project_docs_title()}</h1>
          {empty ? (
            <p className="text-body text-muted-foreground">
              {m.project_docs_home_empty()}
            </p>
          ) : null}
        </div>
        {canWrite ? (
          <Button
            variant="secondary"
            onClick={() => {
              setFailure(null)
              void createDoc({ orgSlug, slug, parentId: null }).then(setFailure)
            }}
          >
            <FilePlus2 />
            {m.project_docs_new_doc()}
          </Button>
        ) : null}
      </PageHeader>
      {failure && (
        <p role="alert" className="text-body text-destructive">
          {failure}
        </p>
      )}
      {pinned.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="px-1 text-caption text-muted-foreground">
            {m.project_docs_home_pinned()}
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
            {pinned.map((doc) => (
              <PinnedCard key={doc.id} doc={doc} tree={tree} />
            ))}
          </div>
        </section>
      ) : null}
      {empty ? null : <DocList tree={tree} />}
    </PageContainer>
  )
}

function PinnedCard({
  doc,
  tree
}: Readonly<{ doc: DocSummary; tree: DocTree }>) {
  const { orgSlug, slug } = useProjectRoute()
  const now = useNow()
  const detail = useAtomValue(docFor(docRequest(orgSlug, slug, doc.id)))
  const children = childrenOf(tree, doc.id)
  return (
    <BoardCard
      link={
        <ItemLink
          aria-label={doc.title}
          render={
            <Link
              to="/orgs/$orgSlug/projects/$slug/docs/$id"
              params={{ orgSlug, slug, id: doc.id }}
            />
          }
        />
      }
      meta={
        <>
          <FileText
            className="size-4 shrink-0 self-center"
            strokeWidth={1.75}
          />
          {children.length > 0
            ? m.project_docs_home_pages({ count: children.length })
            : doc.updatedAt === null
              ? null
              : m.project_docs_home_edited({
                  when: formatRelative(doc.updatedAt, now)
                })}
        </>
      }
      title={doc.title}
    >
      {children.length > 0 ? (
        <ul className="mb-1 flex flex-col gap-0.5 text-caption text-muted-foreground">
          {children.slice(0, 3).map((child) => (
            <li key={child.id} className="truncate">
              {child.title}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-1 line-clamp-3 min-h-[3lh] text-caption text-muted-foreground">
          {Result.isSuccess(detail) ? excerpt(detail.value.content) : null}
        </p>
      )}
    </BoardCard>
  )
}

function DocList({ tree }: Readonly<{ tree: DocTree }>) {
  const now = useNow()
  const [filter, setFilter] = useState("")
  const needle = filter.trim().toLowerCase()
  const shown = tree.docs
    .filter((doc) => doc.title.toLowerCase().includes(needle))
    .toSorted(newestFirst)
  return (
    <section className="flex flex-col gap-3">
      <InputGroup className="max-w-sm">
        <InputGroupAddon>
          <Search className="size-4" strokeWidth={1.75} />
        </InputGroupAddon>
        <InputGroupInput
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={m.project_docs_home_filter()}
          aria-label={m.project_docs_home_filter()}
        />
        {filter ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setFilter("")}
            aria-label={m.project_docs_home_clear_filter()}
            className="shrink-0"
          >
            <X strokeWidth={1.75} />
          </Button>
        ) : null}
      </InputGroup>
      {shown.length === 0 ? (
        <p className="px-1 text-body text-muted-foreground">
          {m.project_docs_home_no_match()}
        </p>
      ) : null}
      <ListHoverScope className="flex flex-col gap-1">
        {groups.map((group) => (
          <DocSection
            key={group.key}
            label={group.label()}
            docs={shown.filter((doc) => recency(doc, now) === group.key)}
            tree={tree}
            now={now}
          />
        ))}
      </ListHoverScope>
    </section>
  )
}

function DocSection({
  label,
  docs,
  tree,
  now
}: Readonly<{
  label: string
  docs: ReadonlyArray<DocSummary>
  tree: DocTree
  now: number
}>) {
  const [collapsed, setCollapsed] = useState(false)
  if (docs.length === 0) return null
  return (
    <section className="flex flex-col">
      <ListSectionHeader
        icon={null}
        label={label}
        count={docs.length}
        countLabel={m.project_docs_home_pages({ count: docs.length })}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        collapseLabel={m.project_docs_home_collapse({ label })}
      />
      <ListSectionBody collapsed={collapsed}>
        <div className={listGridClassName}>
          {docs.map((doc) => (
            <DocRow key={doc.id} doc={doc} tree={tree} now={now} />
          ))}
        </div>
      </ListSectionBody>
    </section>
  )
}

function DocRow({
  doc,
  tree,
  now
}: Readonly<{ doc: DocSummary; tree: DocTree; now: number }>) {
  const { orgSlug, slug } = useProjectRoute()
  const path = ancestorsOf(tree, doc.id)
    .map((each) => each.title)
    .join(" / ")
  return (
    <ListRow
      link={
        <ItemLink
          aria-label={doc.title}
          render={
            <Link
              to="/orgs/$orgSlug/projects/$slug/docs/$id"
              params={{ orgSlug, slug, id: doc.id }}
            />
          }
        />
      }
      status={
        <FileText className="size-4 text-muted-foreground" strokeWidth={1.75} />
      }
      title={
        <span className="flex min-w-0 items-baseline gap-2">
          <ListRowTitle>{doc.title}</ListRowTitle>
          {path === "" ? null : (
            <span className="hidden truncate text-caption text-muted-foreground @md/list:inline">
              {path}
            </span>
          )}
        </span>
      }
      trailing={
        doc.updatedAt === null ? null : (
          <span className="text-caption text-muted-foreground">
            {m.project_docs_home_edited({
              when: formatRelative(doc.updatedAt, now)
            })}
          </span>
        )
      }
    />
  )
}
