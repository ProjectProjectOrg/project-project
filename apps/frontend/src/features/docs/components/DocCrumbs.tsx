import { useAtomValue } from "@effect/atom-react"
import type { DocId, DocSummary } from "@pp/shared"
import { BreadcrumbItem } from "@pp/ui/breadcrumbs"
import { Popover, PopoverContent, PopoverTrigger } from "@pp/ui/popover"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import { useState } from "react"

import {
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { DocJumpMenu } from "@/features/docs/components/DocJumpMenu"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docLink, spaceDocsLink } from "@/features/docs/lib/docLink"
import { projectOf } from "@/features/docs/lib/docSpaces"
import { ancestorsOf } from "@/features/docs/lib/docTree"
import { m } from "@/paraglide/messages"

type DocCrumbProps = Readonly<{ orgSlug: string; id: DocId }>

type DocsResult = Atom.Type<ReturnType<typeof orgDocsFor>>

const noDocs: Atom.Atom<DocsResult> = Atom.make(Result.initial())

// The pages above the open doc, from the top down.
export function useDocAncestors(doc: DocCrumbProps | null) {
  const result = useAtomValue(
    doc === null ? noDocs : orgDocsFor(orgDocsRequest(doc.orgSlug))
  )
  return doc !== null && Result.isSuccess(result)
    ? ancestorsOf(result.value, doc.id)
    : []
}

export function DocCrumb({ orgSlug, id }: DocCrumbProps) {
  const result = useAtomValue(orgDocFor(orgDocRequest(orgSlug, id)))
  return (
    <BreadcrumbItem
      label={Result.isSuccess(result) ? result.value.title : null}
      loadingWidth="12ch"
      loadingLabel={m.nav_crumb_loading({ slug: id })}
    />
  )
}

export function DocSpaceCrumb({
  orgSlug,
  project,
  id
}: DocCrumbProps & Readonly<{ project: string | null }>) {
  const [open, setOpen] = useState(false)
  const tree = useAtomValue(orgDocsFor(orgDocsRequest(orgSlug)))
  const opened = useAtomValue(orgDocFor(orgDocRequest(orgSlug, id)))
  const spaceView = useSpaceView(orgSlug)
  const docs = Result.isSuccess(tree) ? tree.value : null
  const space =
    docs?.docs.find((doc) => doc.id === id)?.space ??
    (Result.isSuccess(opened) ? opened.value.space : null)
  const label = () => {
    if (space === null) return null
    return project !== null && projectOf(space) === project
      ? m.project_docs_title()
      : spaceView(space).label
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <BreadcrumbItem
        label={label()}
        loadingWidth="8ch"
        loadingLabel={m.nav_crumb_loading({ slug: id })}
        render={
          space === null ? undefined : docs === null ? (
            <Link {...spaceDocsLink(orgSlug, space)} />
          ) : (
            <PopoverTrigger />
          )
        }
      />
      <PopoverContent
        align="start"
        className="w-[min(22rem,calc(100vw-2rem))] overflow-hidden p-0"
      >
        {docs === null || space === null ? null : (
          <DocJumpMenu
            orgSlug={orgSlug}
            tree={docs}
            space={space}
            openId={id}
            project={project}
            onClose={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

export function DocAncestorCrumb({
  orgSlug,
  project,
  doc
}: Readonly<{ orgSlug: string; project: string | null; doc: DocSummary }>) {
  return (
    <BreadcrumbItem
      label={doc.title}
      render={
        <Link
          {...docLink(orgSlug, doc.id, project)}
          activeOptions={{ exact: true }}
        />
      }
    />
  )
}
