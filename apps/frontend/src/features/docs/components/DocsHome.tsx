import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import type { DocSpaceRef, DocSpaceSummary, DocTree } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import type { ComponentProps } from "react"

import { ErrorPage } from "@/components/shell/ErrorPage"
import { PageContainer, PageHeader } from "@/components/shell/Page"
import {
  docsNotice,
  docSpacesFor,
  docSpacesRequest,
  orgDocsFor,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { DocCards } from "@/features/docs/components/DocCards"
import { DocList } from "@/features/docs/components/DocList"
import { DocNotFound } from "@/features/docs/components/DocNotFound"
import { DocsEmpty } from "@/features/docs/components/DocsEmpty"
import { EmptyProjects } from "@/features/docs/components/EmptyProjects"
import { NewPageButton } from "@/features/docs/components/NewPageButton"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import {
  docsIn,
  orderedSpaces,
  sameSpace,
  spaceKey,
  writableSpaces
} from "@/features/docs/lib/docSpaces"
import {
  cardDocs,
  cardLimit,
  docsInView,
  type DocsView
} from "@/features/docs/lib/docsView"
import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

const titleOf = (view: DocsView) => {
  if (view.kind === "projects") return m.project_docs_place_projects()
  if (view.kind === "home" || view.space.kind === "project")
    return m.project_docs_title()
  return view.space.kind === "personal"
    ? m.project_docs_place_personal()
    : m.project_docs_place_general()
}

const inView = (space: DocSpaceRef, view: DocsView) => {
  if (view.kind === "home") return true
  if (view.kind === "projects") return space.kind === "project"
  return sameSpace(space, view.space)
}

export function DocsHome({
  orgSlug,
  view
}: Readonly<{ orgSlug: string; view: DocsView }>) {
  const docs = orgDocsFor(orgDocsRequest(orgSlug))
  const spaces = docSpacesFor(docSpacesRequest(orgSlug))
  const refreshDocs = useAtomRefresh(docs)
  const refreshSpaces = useAtomRefresh(spaces)
  const result = Result.all([useAtomValue(docs), useAtomValue(spaces)])
  const failed = (error: ComponentProps<typeof ErrorPage>["error"]) => (
    <ErrorPage
      contained
      error={error}
      reset={() => {
        refreshDocs()
        refreshSpaces()
      }}
      title={m.project_docs_load_error_title()}
    />
  )
  return Result.matchWithError(result, {
    onInitial: () => null,
    onError: failed,
    onDefect: failed,
    onSuccess: ({ value: [tree, all] }) => {
      const shown = all.filter((space) => inView(space, view))
      return view.kind === "space" && shown.length === 0 ? (
        <DocNotFound />
      ) : (
        <LoadedDocs
          orgSlug={orgSlug}
          view={view}
          tree={docsInView(tree, view)}
          spaces={shown}
        />
      )
    }
  })
}

function LoadedDocs({
  orgSlug,
  view,
  tree,
  spaces
}: Readonly<{
  orgSlug: string
  view: DocsView
  tree: DocTree
  spaces: ReadonlyArray<DocSpaceSummary>
}>) {
  const now = useNow()
  const spaceView = useSpaceView(orgSlug)
  const pins = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const notice = useAtomValue(docsNotice(orgDocsRequest(orgSlug)))
  const sorted = orderedSpaces(spaces, (space) => spaceView(space).label)
  const empty = tree.docs.length === 0
  const showSpace = view.kind !== "space"
  const writable = writableSpaces(sorted)
  const cards = cardDocs(tree, view, Result.isSuccess(pins) ? pins.value : [])
  const header = (
    <PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-display font-bold">{titleOf(view)}</h1>
        {empty ? null : <NewPageButton orgSlug={orgSlug} spaces={writable} />}
      </div>
      {!empty && view.kind === "space" && view.space.kind === "personal" ? (
        <p>{m.project_docs_personal_hint()}</p>
      ) : null}
    </PageHeader>
  )
  const alert =
    notice === null ? null : (
      <p role="alert" className="text-body text-destructive">
        {notice}
      </p>
    )
  if (empty)
    return (
      <div className="flex flex-1 flex-col gap-6">
        <PageContainer width="focused">
          {header}
          {alert}
        </PageContainer>
        <DocsEmpty
          orgSlug={orgSlug}
          view={view}
          spaces={sorted}
          writable={writable}
        />
      </div>
    )
  return (
    <PageContainer width="focused">
      {header}
      {alert}
      <DocCards
        orgSlug={orgSlug}
        cards={cards}
        limit={cardLimit(view)}
        tree={tree}
        showSpace={showSpace}
        now={now}
      />
      <DocList
        key={view.kind === "space" ? spaceKey(view.space) : view.kind}
        orgSlug={orgSlug}
        view={view}
        tree={tree}
        spaces={sorted}
        cards={cards}
        now={now}
      />
      {view.kind === "projects" ? (
        <EmptyProjects
          orgSlug={orgSlug}
          spaces={sorted.filter(
            (space) => docsIn(tree, space).docs.length === 0
          )}
        />
      ) : null}
    </PageContainer>
  )
}
