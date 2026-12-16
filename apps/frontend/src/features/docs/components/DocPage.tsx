import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, type Doc } from "@pp/shared"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import { getRouteApi } from "@tanstack/react-router"
import * as Cause from "effect/Cause"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"

import { ErrorPage } from "@/components/shell/ErrorPage"
import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { PageContainer, PageHeader } from "@/components/shell/Page"
import { docFor, docRequest, updateDoc } from "@/features/docs/atoms/docs"
import { DocPinButton } from "@/features/docs/components/DocPinButton"
import { DocTitle } from "@/features/docs/components/DocTitle"
import { EditableMarkdown } from "@/features/editor/components/DeferredEditableMarkdown"
import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/orgs/$orgSlug/projects/$slug/docs/$id")

const decodeDocId = Schema.decodeUnknownOption(DocId)

export function DocPage() {
  const params = routeApi.useParams()
  return Option.match(decodeDocId(params.id), {
    onNone: () => <DocNotFound />,
    onSome: (id) => <LoadedDoc id={id} />
  })
}

function DocNotFound() {
  return (
    <NotFoundPage
      contained
      title={m.project_docs_not_found_title()}
      body={m.project_docs_not_found_body()}
    />
  )
}

function LoadedDoc({ id }: Readonly<{ id: DocId }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = docRequest(orgSlug, slug, id)
  const result = useAtomValue(docFor(req))
  const refresh = useAtomRefresh(docFor(req))
  const failed = (error: unknown) => (
    <ErrorPage
      contained
      error={error}
      reset={refresh}
      title={m.project_docs_load_error_title()}
    />
  )
  return Result.matchWithError(result, {
    onInitial: () => null,
    onError: (error) =>
      Match.value(error).pipe(
        Match.tag("NotFound", () => <DocNotFound />),
        Match.orElse(failed)
      ),
    onDefect: failed,
    onSuccess: ({ value }) => <DocView key={value.id} doc={value} />
  })
}

function DocView({ doc }: Readonly<{ doc: Doc }>) {
  const { orgSlug, slug } = useProjectRoute()
  const project = useProject()
  const canEdit = ProjectPolicy.canWriteDocs(useProjectActor())
  const update = useAtomSet(updateDoc(docRequest(orgSlug, slug, doc.id)), {
    mode: "promiseExit"
  })
  return (
    <PageContainer width="focused">
      <PageHeader className="flex-row items-center justify-between gap-3">
        <DocTitle doc={doc} canEdit={canEdit} />
        <DocPinButton id={doc.id} title={doc.title} />
      </PageHeader>
      <MentionScopeProvider scope={{ orgSlug, slug, members: project.members }}>
        <EditableMarkdown
          markdown={doc.content}
          editorKey={`doc:${doc.id}`}
          canEdit={canEdit}
          blank={doc.content.trim().length === 0}
          placeholder={m.project_docs_placeholder()}
          onSave={async (content) => {
            const exit = await update({ content })
            if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
          }}
        />
      </MentionScopeProvider>
    </PageContainer>
  )
}
