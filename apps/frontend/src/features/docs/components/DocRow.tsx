import type { DocSummary } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { ItemLink } from "@pp/ui/item-link"
import { ListRow, ListRowTitle } from "@pp/ui/list-row"
import { ListRowCrumbs, type ListRowCrumb } from "@pp/ui/list-row-crumbs"
import { TextLink } from "@pp/ui/text-link"
import { Link } from "@tanstack/react-router"

import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocMoveItem } from "@/features/docs/components/DocMove"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docLink } from "@/features/docs/lib/docLink"
import { formatRelative } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocRow({
  orgSlug,
  doc,
  parents,
  now,
  showSpace = false
}: Readonly<{
  orgSlug: string
  doc: DocSummary
  parents: ReadonlyArray<DocSummary>
  now: number
  showSpace?: boolean
}>) {
  const project = useDocsProject()
  const space = useSpaceView(orgSlug)(doc.space)
  const spaceCrumb: ReadonlyArray<ListRowCrumb> = showSpace
    ? [
        {
          id: "space",
          full: (
            <span className="max-w-[24ch] shrink-0 truncate text-muted-foreground">
              {space.label}
            </span>
          ),
          short: (
            <span className="text-muted-foreground">
              {m.project_docs_home_folded_parent()}
            </span>
          )
        }
      ]
    : []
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
      <ListRow
        link={
          <ItemLink
            aria-label={doc.title}
            render={<Link {...docLink(orgSlug, doc.id, project)} />}
          />
        }
        status={
          <span className="pointer-events-none flex text-muted-foreground">
            {showSpace ? (
              space.mark
            ) : (
              <FileText className="size-4" strokeWidth={1.75} />
            )}
          </span>
        }
        title={
          <>
            <ListRowCrumbs
              crumbs={[
                ...spaceCrumb,
                ...parents.map((parent) => {
                  const to = (
                    <Link
                      {...docLink(orgSlug, parent.id, project)}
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
                })
              ]}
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
