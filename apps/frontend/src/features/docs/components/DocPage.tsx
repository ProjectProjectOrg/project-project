import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, type Doc } from "@pp/shared"
import {
  MentionScopeProvider,
  type MentionMember
} from "@pp/ui/editor/mentions/scope"
import type { AvatarSubject } from "@pp/ui/member-avatar"
import { getRouteApi, useRouter } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import type { LexicalEditor } from "lexical"
import { useEffect, useMemo, useState, type ComponentProps } from "react"

import { BackButton } from "@/components/shell/BackButton"
import { ErrorPage } from "@/components/shell/ErrorPage"
import { currentUserId } from "@/features/auth/atoms/auth"
import {
  docsNotice,
  orgDocFor,
  orgDocRequest,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { DocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { DocBranchPages } from "@/features/docs/components/DocBranchPages"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocMoveItem } from "@/features/docs/components/DocMove"
import { DocNotFound } from "@/features/docs/components/DocNotFound"
import { DocOutline } from "@/features/docs/components/DocOutline"
import {
  DocPinItems,
  useDocPinFailure
} from "@/features/docs/components/DocPinItems"
import { DocPresenceStack } from "@/features/docs/components/DocPresenceStack"
import { DocProperties } from "@/features/docs/components/DocProperties"
import { DocSubpages } from "@/features/docs/components/DocSubpages"
import { DocTitle } from "@/features/docs/components/DocTitle"
import { usePlacedDoc } from "@/features/docs/hooks/usePlacedDoc"
import { docBeingCreated } from "@/features/docs/lib/createUntitledDoc"
import { docLink, docPath } from "@/features/docs/lib/docLink"
import { sameSpace } from "@/features/docs/lib/docSpaces"
import { orgMembers, orgRequest } from "@/features/organizations/atoms/orgs"
import { orgStorage, storageRequest } from "@/features/projects/atoms/storage"
import { ProjectScope } from "@/features/projects/components/ProjectLayout"
import { useProject } from "@/features/projects/hooks/useProject"
import { useProjectChanges } from "@/features/projects/hooks/useProjectChanges"
import { createTicketInProject } from "@/features/tickets/atoms/createTicket"
import { TicketPageShell } from "@/features/tickets/components/ticket-page/TicketPageShell"
import { ticketKeyWidth } from "@/features/tickets/lib/ticketKeyWidth"
import { useProjectActor } from "@/hooks/useActor"
import { appHotkeys } from "@/lib/appHotkeys"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/orgs/$orgSlug/docs/$id")

const decodeDocId = Schema.decodeUnknownOption(DocId)

export function DocPage() {
  const { orgSlug, id } = routeApi.useParams()
  return Option.match(decodeDocId(id), {
    onNone: () => <DocNotFound />,
    onSome: (docId) => <LoadedDoc orgSlug={orgSlug} id={docId} />
  })
}

function LoadedDoc({ orgSlug, id }: Readonly<{ orgSlug: string; id: DocId }>) {
  const atom = orgDocFor(orgDocRequest(orgSlug, id))
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  const router = useRouter()
  const { space: loaded } = routeApi.useLoaderData()
  const moved =
    Result.isSuccess(result) &&
    loaded !== null &&
    !sameSpace(result.value.space, loaded)
  // The editor starts from the room the route loaded, so a moved doc loads
  // again before its page changes over to the new space.
  useEffect(() => {
    if (moved)
      void router.invalidate({
        filter: (match) => match.routeId === routeApi.id
      })
  }, [moved, router])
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
    onSuccess: ({ value: doc }) => {
      const space = loaded ?? doc.space
      return space.kind === "project" ? (
        <ProjectScope orgSlug={orgSlug} slug={space.projectSlug}>
          {() => (
            <ProjectDoc
              key={doc.id}
              orgSlug={orgSlug}
              slug={space.projectSlug}
              doc={doc}
            />
          )}
        </ProjectScope>
      ) : (
        <DocView
          key={doc.id}
          orgSlug={orgSlug}
          doc={doc}
          upload={{ slug: "", docSpace: space.kind }}
        />
      )
    }
  })
}

function ProjectDoc({
  orgSlug,
  slug,
  doc
}: Readonly<{ orgSlug: string; slug: string; doc: Doc }>) {
  useProjectChanges(orgSlug, slug)
  const project = useProject()
  const actor = useProjectActor()
  const createTicket = useAtomSet(createTicketInProject, {
    mode: "promiseExit"
  })
  const [ticketFailure, setTicketFailure] = useState<string | null>(null)
  // A line of the doc becomes a ticket that says where it came from.
  const makeTicket =
    ProjectPolicy.canWriteDocs(actor) && actor.call("tickets", "create")
      ? {
          shortcut: appHotkeys["docs.make-ticket"].defaultHotkey,
          create: async (title: string) => {
            const exit = await createTicket({
              orgSlug,
              slug,
              payload: {
                title,
                body: m.project_docs_ticket_source({
                  doc: `[${doc.title}](${docPath(orgSlug, doc.id)})`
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
  return (
    <div
      className="contents"
      style={{ "--ticket-key-width": ticketKeyWidth(project) }}
    >
      <DocView
        orgSlug={orgSlug}
        doc={doc}
        upload={{ slug }}
        project={project}
        makeTicket={makeTicket}
        ticketFailure={ticketFailure}
      />
    </div>
  )
}

const NO_MEMBERS: ReadonlyArray<MentionMember> = []

function DocView({
  orgSlug,
  doc,
  upload,
  project,
  makeTicket,
  ticketFailure = null
}: Readonly<{
  orgSlug: string
  doc: Doc
  upload: Pick<
    ComponentProps<typeof DocRoomEditor>["attachments"] & {},
    "slug" | "docSpace"
  >
  project?: ReturnType<typeof useProject>
  makeTicket?: ComponentProps<typeof DocRoomEditor>["makeTicket"]
  ticketFailure?: string | null
}>) {
  const { room } = routeApi.useLoaderData()
  const placed = usePlacedDoc(orgSlug, doc)
  const from =
    routeApi.useSearch({ select: (search) => search.project }) ?? null
  const userId = useAtomValue(currentUserId)
  const notice = useAtomValue(docsNotice(orgDocsRequest(orgSlug)))
  const pinFailure = useDocPinFailure(orgSlug, doc.id)
  const [created] = useState(
    () => docBeingCreated(doc.id) ?? Promise.resolve(true)
  )
  const storageResult = useAtomValue(orgStorage(storageRequest(orgSlug)))
  const attachments = {
    ...upload,
    orgSlug,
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
        : (project?.members ?? NO_MEMBERS),
    [orgPeople, project?.members]
  )
  return (
    <DocContextMenu
      items={
        <>
          <DocMoveItem orgSlug={orgSlug} doc={placed} />
          <DocPinItems
            orgSlug={orgSlug}
            id={doc.id}
            title={doc.title}
            space={placed.space}
          />
        </>
      }
    >
      <div data-doc-page className="contents">
        <TicketPageShell
          gutter="blocks"
          back={
            <BackButton
              fallback={
                placed.parentId !== null
                  ? docLink(orgSlug, placed.parentId, from)
                  : from === null
                    ? { to: "/orgs/$orgSlug/docs", params: { orgSlug } }
                    : {
                        to: "/orgs/$orgSlug/projects/$slug/docs",
                        params: { orgSlug, slug: from }
                      }
              }
              className="-ml-2 shrink-0"
            />
          }
          header={
            <div className="flex w-full min-w-0 items-center gap-3">
              <DocTitle orgSlug={orgSlug} doc={doc} />
              {placed.space.kind === "personal" ? null : (
                <DocPresenceStack members={here} />
              )}
            </div>
          }
          aside={
            <DocProperties
              orgSlug={orgSlug}
              doc={doc}
              placed={placed}
              updatedAt={editedAt ?? doc.updatedAt}
              members={people}
            >
              {editor === null ? null : <DocOutline editor={editor} />}
              <DocBranchPages orgSlug={orgSlug} doc={placed} />
            </DocProperties>
          }
        >
          <main className="flex min-w-0 flex-col">
            <DocSubpages orgSlug={orgSlug} doc={placed} />
            {[notice, ticketFailure, pinFailure].map((failure) =>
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
                slug: upload.slug,
                members: project?.members ?? people,
                projectKey: project?.key
              }}
            >
              {userId === undefined ? null : (
                <DocRoomEditor
                  created={created}
                  url={`${scheme}://${window.location.host}/api${docPath(orgSlug, doc.id)}/room`}
                  initialRoom={room}
                  userId={userId}
                  members={people}
                  canEdit={doc.canWrite}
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
