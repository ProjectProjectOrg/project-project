import { useAtomValue } from "@effect/atom-react"
import { SidebarPin, type DocId } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { SidebarRow, SidebarSection } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useDocsTree } from "@/features/docs/components/docs-tree/docsTreeContext"
import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { m } from "@/paraglide/messages"

type PinnedRow = Readonly<{ id: DocId; title: string }>

export function PinnedDocs() {
  const tree = useDocsTree()
  const { orgSlug, slug } = tree.req.params
  const pins = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const titles = new Map(tree.docs.docs.map((doc) => [doc.id, doc.title]))
  const everyone = tree.docs.docs
    .filter((doc) => doc.pinned)
    .toSorted((a, b) => a.title.localeCompare(b.title))
  const mine = Result.isSuccess(pins)
    ? pins.value
        .filter(SidebarPin.isAnyOf(["doc"]))
        .filter((pin) => pin.projectSlug === slug)
        .map((pin) => ({
          id: pin.ref,
          title: titles.get(pin.ref) ?? pin.doc.title
        }))
    : []
  if (everyone.length === 0 && mine.length === 0) return null
  return (
    <>
      <PinnedSection label={m.project_docs_sidebar_pinned()} rows={everyone} />
      <PinnedSection label={m.project_docs_sidebar_mine()} rows={mine} />
      <SidebarSection label={m.project_docs_sidebar_pages()} />
    </>
  )
}

function PinnedSection({
  label,
  rows
}: Readonly<{ label: string; rows: ReadonlyArray<PinnedRow> }>) {
  const tree = useDocsTree()
  const { orgSlug, slug } = tree.req.params
  if (rows.length === 0) return null
  return (
    <SidebarSection label={label}>
      {rows.map((row) => (
        <DocContextMenu
          key={row.id}
          items={<DocPinItems req={tree.req} id={row.id} title={row.title} />}
        >
          <SidebarRow
            icon={<FileText />}
            label={row.title}
            render={
              <Link
                to="/orgs/$orgSlug/projects/$slug/docs/$id"
                params={{ orgSlug, slug, id: row.id }}
              />
            }
          />
        </DocContextMenu>
      ))}
    </SidebarSection>
  )
}
