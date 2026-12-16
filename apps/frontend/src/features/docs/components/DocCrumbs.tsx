import { useAtomValue } from "@effect/atom-react"
import type { DocId, DocSummary } from "@pp/shared"
import { BreadcrumbItem } from "@pp/ui/breadcrumbs"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import {
  docFor,
  docRequest,
  docsFor,
  docsRequest
} from "@/features/docs/atoms/docs"
import { ancestorsOf } from "@/features/docs/lib/docTree"
import { m } from "@/paraglide/messages"

type DocCrumbProps = Readonly<{ orgSlug: string; slug: string; id: DocId }>

type DocsResult = Atom.Type<ReturnType<typeof docsFor>>

const noDocs: Atom.Atom<DocsResult> = Atom.make(Result.initial())

// The pages above the open doc, from the top down.
export function useDocAncestors(doc: DocCrumbProps | null) {
  const result = useAtomValue(
    doc === null ? noDocs : docsFor(docsRequest(doc.orgSlug, doc.slug))
  )
  return doc !== null && Result.isSuccess(result)
    ? ancestorsOf(result.value, doc.id)
    : []
}

export function DocCrumb({ orgSlug, slug, id }: DocCrumbProps) {
  const result = useAtomValue(docFor(docRequest(orgSlug, slug, id)))
  return (
    <BreadcrumbItem
      label={Result.isSuccess(result) ? result.value.title : null}
      loadingWidth="12ch"
      loadingLabel={m.nav_crumb_loading({ slug: id })}
    />
  )
}

export function DocAncestorCrumb({
  orgSlug,
  slug,
  doc
}: Readonly<{ orgSlug: string; slug: string; doc: DocSummary }>) {
  return (
    <BreadcrumbItem
      label={doc.title}
      render={
        <Link
          to="/orgs/$orgSlug/projects/$slug/docs/$id"
          params={{ orgSlug, slug, id: doc.id }}
          activeOptions={{ exact: true }}
        />
      }
    />
  )
}
