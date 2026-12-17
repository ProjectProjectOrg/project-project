import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, type Doc } from "@pp/shared"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import { getRouteApi } from "@tanstack/react-router"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"

import { ErrorPage } from "@/components/shell/ErrorPage"
import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { PageContainer, PageHeader } from "@/components/shell/Page"
import { currentUserId } from "@/features/auth/atoms/auth"
import { docFor, docRequest } from "@/features/docs/atoms/docs"
import { DocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { DocPinButton } from "@/features/docs/components/DocPinButton"
import { DocTitle } from "@/features/docs/components/DocTitle"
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
  const userId = useAtomValue(currentUserId)
  const canEdit = ProjectPolicy.canWriteDocs(useProjectActor())
  const scheme = window.location.protocol === "https:" ? "wss" : "ws"
  return (
    <PageContainer data-doc-page width="focused" className="flex-1">
      <PageHeader className="flex-row items-center justify-between gap-3">
        <DocTitle doc={doc} canEdit={canEdit} />
        <DocPinButton id={doc.id} title={doc.title} />
      </PageHeader>
      <MentionScopeProvider scope={{ orgSlug, slug, members: project.members }}>
        {userId === undefined ? null : (
          <DocRoomEditor
            url={`${scheme}://${window.location.host}/api/orgs/${orgSlug}/projects/${slug}/docs/${doc.id}/room`}
            userId={userId}
            members={project.members}
            canEdit={canEdit}
          />
        )}
      </MentionScopeProvider>
    </PageContainer>
  )
}
