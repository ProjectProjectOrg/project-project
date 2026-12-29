import { useAtomValue } from "@effect/atom-react"
import type { DocSummary, DocTree } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { Button } from "@pp/ui/button"
import { FileText } from "@pp/ui/icons"
import { ItemLink } from "@pp/ui/item-link"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { orgDocFor, orgDocRequest } from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocMoveItem } from "@/features/docs/components/DocMove"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docLink } from "@/features/docs/lib/docLink"
import { childrenOf } from "@/features/docs/lib/docTree"
import { Markdown } from "@/features/editor/components/Markdown"
import { formatRelative } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocCards({
  orgSlug,
  cards,
  limit,
  tree,
  showSpace,
  now
}: Readonly<{
  orgSlug: string
  cards: ReadonlyArray<DocSummary>
  limit: number
  tree: DocTree
  showSpace: boolean
  now: number
}>) {
  const [all, setAll] = useState(false)
  if (cards.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-3 px-1">
        <h2 className="text-caption text-muted-foreground">
          {m.project_docs_home_pinned()}
        </h2>
        {cards.length > limit ? (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={all}
            onClick={() => setAll((current) => !current)}
          >
            {all
              ? m.project_docs_pinned_show_fewer()
              : m.project_docs_pinned_show_all({ count: cards.length })}
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,13rem))] gap-3">
        {(all ? cards : cards.slice(0, limit)).map((doc) => (
          <DocCard
            key={doc.id}
            orgSlug={orgSlug}
            doc={doc}
            tree={tree}
            showSpace={showSpace}
            now={now}
          />
        ))}
      </div>
    </section>
  )
}

function DocCard({
  orgSlug,
  doc,
  tree,
  showSpace,
  now
}: Readonly<{
  orgSlug: string
  doc: DocSummary
  tree: DocTree
  showSpace: boolean
  now: number
}>) {
  const project = useDocsProject()
  const space = useSpaceView(orgSlug)(doc.space)
  const detail = useAtomValue(orgDocFor(orgDocRequest(orgSlug, doc.id)))
  const subpages = childrenOf(tree, doc.id).length
  const edited =
    doc.updatedAt === null
      ? null
      : m.project_docs_home_edited({ when: formatRelative(doc.updatedAt, now) })
  return (
    <DocContextMenu
      items={
        <>
          <DocMoveItem orgSlug={orgSlug} doc={doc} />
          <DocPinItems
            orgSlug={orgSlug}
            id={doc.id}
            title={doc.title}
            space={doc.space}
          />
        </>
      }
    >
      <BoardCard
        link={
          <ItemLink
            aria-label={doc.title}
            render={<Link {...docLink(orgSlug, doc.id, project)} />}
          />
        }
        meta={
          showSpace ? (
            <>
              <span className="flex shrink-0 self-center">{space.mark}</span>
              <span className="min-w-0 truncate">{space.label}</span>
            </>
          ) : (
            <>
              <FileText
                className="size-4 shrink-0 self-center"
                strokeWidth={1.75}
              />
              {subpages > 0
                ? m.project_docs_home_pages({ count: subpages })
                : edited}
            </>
          )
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
