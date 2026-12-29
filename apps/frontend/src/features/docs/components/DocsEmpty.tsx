import type { DocSpaceSummary } from "@pp/shared"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import { Building2, FileText, LayoutGrid, UserRound } from "@pp/ui/icons"

import { NewPageButton } from "@/features/docs/components/NewPageButton"
import type { DocsView } from "@/features/docs/lib/docsView"
import { m } from "@/paraglide/messages"

const COPY = {
  home: {
    icon: FileText,
    title: m.project_docs_empty_home_title,
    body: m.project_docs_empty_home_body
  },
  personal: {
    icon: UserRound,
    title: m.project_docs_empty_personal_title,
    body: m.project_docs_empty_personal_body
  },
  general: {
    icon: Building2,
    title: m.project_docs_empty_general_title,
    body: m.project_docs_empty_general_body
  },
  project: {
    icon: FileText,
    title: m.project_docs_empty_project_title,
    body: m.project_docs_empty_project_body
  },
  projects: {
    icon: LayoutGrid,
    title: m.project_docs_empty_projects_title,
    body: m.project_docs_empty_projects_body
  }
}

export function DocsEmpty({
  orgSlug,
  view,
  spaces,
  writable
}: Readonly<{
  orgSlug: string
  view: DocsView
  spaces: ReadonlyArray<DocSpaceSummary>
  writable: ReadonlyArray<DocSpaceSummary>
}>) {
  const guestHome =
    view.kind === "home" && spaces.every((space) => space.kind === "project")
  const place = view.kind === "space" ? view.space.kind : view.kind
  const { icon: Icon, title, body } = COPY[guestHome ? "projects" : place]
  return (
    <Empty variant="bleed" intensity="subtle">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon strokeWidth={1.75} />
        </EmptyMedia>
        <EmptyTitle>{title()}</EmptyTitle>
        <EmptyDescription>
          {writable.length === 0 ? m.project_docs_empty_read_only() : body()}
        </EmptyDescription>
      </EmptyHeader>
      {writable.length === 0 ? null : (
        <EmptyContent>
          <NewPageButton
            orgSlug={orgSlug}
            spaces={writable}
            variant="primary"
          />
        </EmptyContent>
      )}
    </Empty>
  )
}
