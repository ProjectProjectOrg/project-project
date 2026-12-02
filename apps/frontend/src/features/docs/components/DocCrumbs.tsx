import { useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { ancestorFolders, docName, type DocId } from "@pp/shared"
import { BreadcrumbItem } from "@pp/ui/breadcrumbs"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { FilePlus2, FileText } from "@pp/ui/icons"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import {
  docFor,
  docRequest,
  docsFor,
  docsRequest
} from "@/features/docs/atoms/docs"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { docsIn } from "@/features/docs/lib/docTree"
import {
  projectActor,
  projectRequest
} from "@/features/projects/atoms/projects"
import { m } from "@/paraglide/messages"

type DocCrumbProps = Readonly<{ orgSlug: string; slug: string; id: DocId }>

type DocResult = Atom.Type<ReturnType<typeof docFor>>

const noDoc: Atom.Atom<DocResult> = Atom.make(Result.initial())

export function useDocFolders(doc: DocCrumbProps | null) {
  const result = useAtomValue(
    doc === null ? noDoc : docFor(docRequest(doc.orgSlug, doc.slug, doc.id))
  )
  return Result.isSuccess(result) ? ancestorFolders(result.value.path) : []
}

export function DocCrumb({ orgSlug, slug, id }: DocCrumbProps) {
  const result = useAtomValue(docFor(docRequest(orgSlug, slug, id)))
  return (
    <BreadcrumbItem
      label={Result.isSuccess(result) ? docName(result.value.path) : null}
      loadingWidth="12ch"
      loadingLabel={m.nav_crumb_loading({ slug: id })}
    />
  )
}

export function DocFolderCrumb({
  orgSlug,
  slug,
  folder
}: Readonly<{ orgSlug: string; slug: string; folder: string }>) {
  return (
    <BreadcrumbItem
      label={docName(folder)}
      render={<FolderMenu orgSlug={orgSlug} slug={slug} folder={folder} />}
    />
  )
}

function FolderMenu({
  orgSlug,
  slug,
  folder,
  ...overlay
}: Readonly<{
  orgSlug: string
  slug: string
  folder: string
  className?: string
}>) {
  const tree = useAtomValue(docsFor(docsRequest(orgSlug, slug)))
  const actor = useAtomValue(projectActor(projectRequest(orgSlug, slug)))
  const createDoc = useCreateDoc()
  const docs = Result.isSuccess(tree) ? docsIn(tree.value, folder) : []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" aria-label={docName(folder)} />}
        {...overlay}
      />
      <DropdownMenuContent align="start">
        {docs.map((doc) => (
          <DropdownMenuItem
            key={doc.id}
            render={
              <Link
                to="/orgs/$orgSlug/projects/$slug/docs/$id"
                params={{ orgSlug, slug, id: doc.id }}
              />
            }
          >
            <FileText />
            {docName(doc.path)}
          </DropdownMenuItem>
        ))}
        {ProjectPolicy.canWriteDocs(actor) ? (
          <>
            {docs.length === 0 ? null : <DropdownMenuSeparator />}
            <DropdownMenuItem
              onClick={() => void createDoc({ orgSlug, slug, folder })}
            >
              <FilePlus2 />
              {m.project_docs_new_doc_here()}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
