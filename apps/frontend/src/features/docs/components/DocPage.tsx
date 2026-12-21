import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, type Doc } from "@pp/shared"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import type { AvatarSubject } from "@pp/ui/member-avatar"
import { getRouteApi } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import type { LexicalEditor } from "lexical"
import { useMemo, useState, type ComponentProps } from "react"

import { BackButton } from "@/components/shell/BackButton"
import { ErrorPage } from "@/components/shell/ErrorPage"
import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { currentUserId } from "@/features/auth/atoms/auth"
import { docFor, docRequest, docsRequest } from "@/features/docs/atoms/docs"
import { DocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocOutline } from "@/features/docs/components/DocOutline"
import {
  DocPinItems,
  useDocPinFailure
} from "@/features/docs/components/DocPinItems"
import { DocPresenceStack } from "@/features/docs/components/DocPresenceStack"
import { DocProperties } from "@/features/docs/components/DocProperties"
import { DocSubpages } from "@/features/docs/components/DocSubpages"
import { DocTitle } from "@/features/docs/components/DocTitle"
import { docBeingCreated } from "@/features/docs/lib/createUntitledDoc"
import { orgMembers, orgRequest } from "@/features/organizations/atoms/orgs"
import { orgStorage, storageRequest } from "@/features/projects/atoms/storage"
import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import { createTicketInProject } from "@/features/tickets/atoms/createTicket"
import { TicketPageShell } from "@/features/tickets/components/ticket-page/TicketPageShell"
import { useProjectActor } from "@/hooks/useActor"
import { appHotkeys } from "@/lib/appHotkeys"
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
  const failed = (error: ComponentProps<typeof ErrorPage>["error"]) => (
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
  const { room } = routeApi.useLoaderData()
  const { orgSlug, slug } = useProjectRoute()
  const project = useProject()
  const userId = useAtomValue(currentUserId)
  const actor = useProjectActor()
  const canEdit = ProjectPolicy.canWriteDocs(actor)
  const createTicket = useAtomSet(createTicketInProject, {
    mode: "promiseExit"
  })
  const [ticketFailure, setTicketFailure] = useState<string | null>(null)
  const pinFailure = useDocPinFailure(docsRequest(orgSlug, slug), doc.id)
  // A line of the doc becomes a ticket that says where it came from.
  const makeTicket =
    canEdit && actor.call("tickets", "create")
      ? {
          shortcut: appHotkeys["docs.make-ticket"].defaultHotkey,
          create: async (title: string) => {
            const exit = await createTicket({
              orgSlug,
              slug,
              payload: {
                title,
                body: m.project_docs_ticket_source({
                  doc: `[${doc.title}](/orgs/${orgSlug}/projects/${slug}/docs/${doc.id})`
                })
              }
            })
            setTicketFailure(
              Exit.isSuccess(exit) ? null : m.tickets_create_error_fallback()
            )
            return Exit.isSuccess(exit) ? exit.value.id : null
          }
        }
      : undefined
  const [created] = useState(
    () => docBeingCreated(doc.id) ?? Promise.resolve(true)
  )
  const storageResult = useAtomValue(orgStorage(storageRequest(orgSlug)))
  const attachments = {
    orgSlug,
    slug,
    ticketId: null,
    uploadsEnabled:
      Result.isSuccess(storageResult) && storageResult.value.status === "active"
  }
  const scheme = window.location.protocol === "https:" ? "wss" : "ws"
  const [editedAt, setEditedAt] = useState<Date | null>(null)
  const [here, setHere] = useState<ReadonlyArray<AvatarSubject>>([])
  const [editor, setEditor] = useState<LexicalEditor | null>(null)
  // Anyone in the org who can open the doc shows up in it, not only the
  // project's members (an org admin, say); the project's members stand in
  // until the org's have loaded.
  const orgPeople = useAtomValue(orgMembers(orgRequest(orgSlug)))
  const people = useMemo(
    () =>
      Result.isSuccess(orgPeople)
        ? orgPeople.value.members.map(({ userId, name, email, image }) => ({
            id: userId,
            name,
            email,
            image
          }))
        : project.members,
    [orgPeople, project.members]
  )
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
      <div data-doc-page className="contents">
        <TicketPageShell
          back={
            <BackButton
              fallback={
                doc.parentId === null
                  ? {
                      to: "/orgs/$orgSlug/projects/$slug/docs",
                      params: { orgSlug, slug }
                    }
                  : {
                      to: "/orgs/$orgSlug/projects/$slug/docs/$id",
                      params: { orgSlug, slug, id: doc.parentId }
                    }
              }
              className="-ml-2 shrink-0"
            />
          }
          header={
            <div className="flex w-full min-w-0 items-center gap-3">
              <DocTitle doc={doc} canEdit={canEdit} />
              <DocPresenceStack members={here} />
            </div>
          }
          aside={
            <DocProperties
              doc={doc}
              updatedAt={editedAt ?? doc.updatedAt}
              members={project.members}
            >
              {editor === null ? null : <DocOutline editor={editor} />}
            </DocProperties>
          }
        >
          <main className="flex min-w-0 flex-col">
            <DocSubpages id={doc.id} canEdit={canEdit} />
            {[ticketFailure, pinFailure].map((failure) =>
              failure === null ? null : (
                <p
                  key={failure}
                  role="alert"
                  className="pb-2 text-body text-destructive"
                >
                  {failure}
                </p>
              )
            )}
            <MentionScopeProvider
              scope={{
                orgSlug,
                slug,
                members: project.members,
                projectKey: project.key
              }}
            >
              {userId === undefined ? null : (
                <DocRoomEditor
                  created={created}
                  url={`${scheme}://${window.location.host}/api/orgs/${orgSlug}/projects/${slug}/docs/${doc.id}/room`}
                  initialRoom={room}
                  userId={userId}
                  members={people}
                  canEdit={canEdit}
                  onEdit={() =>
                    setEditedAt(DateTime.toDateUtc(DateTime.nowUnsafe()))
                  }
                  onHere={setHere}
                  onEditor={setEditor}
                  makeTicket={makeTicket}
                  attachments={attachments}
                />
              )}
            </MentionScopeProvider>
          </main>
        </TicketPageShell>
      </div>
    </DocContextMenu>
  )
}
