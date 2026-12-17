import { useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import type { DocSummary, DocTree } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { Button } from "@pp/ui/button"
import { Clock, FileText, Plus, Search, X } from "@pp/ui/icons"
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
import { ListRowCrumbs } from "@pp/ui/list-row-crumbs"
import { ListSectionBody, ListSectionHeader } from "@pp/ui/list-section"
import { TextLink } from "@pp/ui/text-link"
import { Link } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { useState, type ReactNode } from "react"

import { PageContainer, PageHeader } from "@/components/shell/Page"
import {
  docFor,
  docRequest,
  docsFor,
  docsRequest
} from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { ancestorsOf, childrenOf } from "@/features/docs/lib/docTree"
import { Markdown } from "@/features/editor/components/Markdown"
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
  const newPage = canWrite ? (
    <Button
      variant="secondary"
      size="sm"
      leadingIcon={Plus}
      onClick={() => {
        setFailure(null)
        void createDoc({ orgSlug, slug, parentId: null }).then(setFailure)
      }}
    >
      {m.project_docs_new_doc()}
    </Button>
  ) : null
  return (
    <PageContainer width="focused">
      <PageHeader>
        <div className="flex flex-col items-start gap-3">
          <h1 className="text-display font-bold">{m.project_docs_title()}</h1>
          {empty ? (
            <p className="text-body text-muted-foreground">
              {m.project_docs_home_empty()}
            </p>
          ) : null}
          {empty ? newPage : null}
        </div>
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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,13rem))] gap-3">
            {pinned.map((doc) => (
              <PinnedCard key={doc.id} doc={doc} tree={tree} />
            ))}
          </div>
        </section>
      ) : null}
      {empty ? null : <DocList tree={tree} action={newPage} />}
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
    <DocContextMenu
      items={
        <DocPinItems
          req={docsRequest(orgSlug, slug)}
          id={doc.id}
          title={doc.title}
        />
      }
    >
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
        title={<span className="text-title">{doc.title}</span>}
      >
        <div inert className="-mx-3 h-44 overflow-hidden mask-b-from-50% px-3">
          <div className="w-[133.333%] origin-top-left scale-75">
            {Result.isSuccess(detail) ? (
              <Markdown blocks="flat">{detail.value.content}</Markdown>
            ) : null}
          </div>
        </div>
      </BoardCard>
    </DocContextMenu>
  )
}

function DocList({
  tree,
  action
}: Readonly<{ tree: DocTree; action: ReactNode }>) {
  const now = useNow()
  const [filter, setFilter] = useState("")
  const needle = filter.trim().toLowerCase()
  const shown = tree.docs
    .filter((doc) => doc.title.toLowerCase().includes(needle))
    .toSorted(newestFirst)
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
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
        {action}
      </div>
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
        icon={
          <Clock className="size-4 text-muted-foreground" strokeWidth={1.75} />
        }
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
  const parents = ancestorsOf(tree, doc.id)
  return (
    <DocContextMenu
      items={
        <DocPinItems
          req={docsRequest(orgSlug, slug)}
          id={doc.id}
          title={doc.title}
        />
      }
    >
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
          <FileText
            className="size-4 text-muted-foreground"
            strokeWidth={1.75}
          />
        }
        title={
          <>
            <ListRowCrumbs
              crumbs={parents.map((parent) => {
                const to = (
                  <Link
                    to="/orgs/$orgSlug/projects/$slug/docs/$id"
                    params={{ orgSlug, slug, id: parent.id }}
                    draggable={false}
                  />
                )
                return {
                  id: parent.id,
                  full: (
                    <TextLink
                      render={to}
                      className="max-w-[24ch] shrink-0 truncate"
                    >
                      {parent.title}
                    </TextLink>
                  ),
                  short: (
                    <TextLink
                      render={to}
                      aria-label={parent.title}
                      className="flex shrink-0"
                    >
                      {m.project_docs_home_folded_parent()}
                    </TextLink>
                  )
                }
              })}
            />
            <ListRowTitle>{doc.title}</ListRowTitle>
          </>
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
    </DocContextMenu>
  )
}
