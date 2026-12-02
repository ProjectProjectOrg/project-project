import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, type Doc } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import { getRouteApi } from "@tanstack/react-router"
import * as Cause from "effect/Cause"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useRef, useState } from "react"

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

type EditorBase = Readonly<{ generation: number; revision: string }>

type Conflict =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "stale" }>
  | Readonly<{ kind: "reloading"; from: string }>

function DocView({ doc }: Readonly<{ doc: Doc }>) {
  const { orgSlug, slug } = useProjectRoute()
  const project = useProject()
  const canEdit = ProjectPolicy.canWriteDocs(useProjectActor())
  const req = docRequest(orgSlug, slug, doc.id)
  const update = useAtomSet(updateDoc(req), { mode: "promiseExit" })
  const refresh = useAtomRefresh(docFor(req))
  const [base, setBase] = useState<EditorBase>({
    generation: 0,
    revision: doc.revision
  })
  const [conflict, setConflict] = useState<Conflict>({ kind: "none" })
  const saved = useRef<EditorBase | null>(null)
  if (conflict.kind === "reloading" && doc.revision !== conflict.from) {
    setBase({ generation: base.generation + 1, revision: doc.revision })
    setConflict({ kind: "none" })
  }

  return (
    <PageContainer width="focused">
      <PageHeader className="flex-row items-center justify-between gap-3">
        <DocTitle doc={doc} canEdit={canEdit} />
        <DocPinButton id={doc.id} path={doc.path} />
      </PageHeader>
      {conflict.kind === "none" ? null : (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl surface-2 px-3 py-2 text-body"
        >
          <span>{m.project_docs_stale_body()}</span>
          <Button
            variant="secondary"
            size="sm"
            disabled={conflict.kind === "reloading"}
            onClick={() => {
              setConflict({ kind: "reloading", from: doc.revision })
              refresh()
            }}
          >
            {m.project_docs_stale_reload()}
          </Button>
        </div>
      )}
      <MentionScopeProvider scope={{ orgSlug, slug, members: project.members }}>
        <EditableMarkdown
          markdown={doc.content}
          editorKey={`doc:${doc.id}:${base.generation}`}
          canEdit={canEdit}
          blank={doc.content.trim().length === 0}
          placeholder={m.project_docs_placeholder()}
          onSave={async (content) => {
            const generation = base.generation
            const revision =
              saved.current?.generation === generation
                ? saved.current.revision
                : base.revision
            const exit = await update({ content, revision })
            if (Exit.isSuccess(exit)) {
              saved.current = { generation, revision: exit.value.revision }
              return
            }
            const stale = Option.exists(
              Cause.findErrorOption(exit.cause),
              (error) =>
                Predicate.isTagged(error, "DocConflict") &&
                error.kind === "stale"
            )
            if (stale) setConflict({ kind: "stale" })
            throw Cause.squash(exit.cause)
          }}
        />
      </MentionScopeProvider>
    </PageContainer>
  )
}
