import type { DocSummary } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { ItemLink } from "@pp/ui/item-link"
import { ListRow, ListRowTitle } from "@pp/ui/list-row"
import { ListRowCrumbs } from "@pp/ui/list-row-crumbs"
import { TextLink } from "@pp/ui/text-link"
import { Link } from "@tanstack/react-router"

import { docsRequest } from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { formatRelative } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocRow({
  doc,
  parents,
  now
}: Readonly<{
  doc: DocSummary
  parents: ReadonlyArray<DocSummary>
  now: number
}>) {
  const { orgSlug, slug } = useProjectRoute()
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
