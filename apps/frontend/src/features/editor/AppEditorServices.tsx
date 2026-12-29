import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import { ticketListTarget } from "@pp/editor-schema/ticket-list-node"
import type { Doc, Ticket, TicketListQuery } from "@pp/shared"
import { markdownHeadings } from "@pp/ui/editor/heading-anchors"
import { isProseQuery } from "@pp/ui/editor/mentions/mention-trigger"
import { useMentionScope } from "@pp/ui/editor/mentions/scope"
import {
  EditorServicesProvider,
  type EditorServices,
  type TicketChipView,
  type TicketListView
} from "@pp/ui/editor/services"
import { useRouter } from "@tanstack/react-router"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as Schema from "effect/Schema"
import { useId, useMemo, useState, type ReactNode } from "react"

import { Keys, projectScope } from "@/api/keys"
import { query } from "@/api/query"
import {
  uploadAttachment,
  uploadAttachmentRequest
} from "@/features/attachments/atoms/attachments"
import {
  idleDocs,
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { docPath } from "@/features/docs/lib/docLink"
import { projectOf } from "@/features/docs/lib/docSpaces"
import {
  figmaTicketLinksAtom,
  figmaTicketLinksRequest
} from "@/features/figma/atoms/figma"
import { useLinkPreview } from "@/features/link-previews/hooks/useLinkPreview"
import { orgMembers, orgRequest } from "@/features/organizations/atoms/orgs"
import { project, projectRequest } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import {
  ticketSummary,
  ticketSummaryRequest
} from "@/features/tickets/atoms/ticketSummary"
import { TicketFilterBar } from "@/features/tickets/components/ticket-list/toolbar"
import {
  PRIORITY_LABELS,
  PRIORITY_META
} from "@/features/tickets/lib/priorityMeta"
import { statusMetaFor } from "@/features/tickets/lib/ticketMeta"
import {
  BacklogSearch,
  ticketQueryFromSearch,
  ticketSearchFromQuery
} from "@/features/tickets/lib/ticketSearch"
import { usePagedSearch } from "@/hooks/usePagedSearch"
import { deferredComponent } from "@/lib/deferredComponent"
import { parseSearch, stringifySearch } from "@/lib/searchParams"

import type { SearchableMentionProvider } from "./mentions/searchable"
import { ticketProvider } from "./mentions/ticketProvider"
import { userProvider } from "./mentions/userProvider"

/*
 * The app's side of the editor (@pp/ui/editor): its data and navigation,
 * provided once around every route (RootComponent).
 */

const { Component: TicketPreviewBody } = deferredComponent(() =>
  import("@/features/tickets/components/TicketHoverCard").then(
    (mod) => mod.TicketPreviewBody
  )
)

const { Component: CommentPreviewBody } = deferredComponent(() =>
  import("@/features/comments/components/CommentHoverCard").then(
    (mod) => mod.CommentPreviewBody
  )
)

const searchSource = (provider: SearchableMentionProvider) => ({
  key: provider.type,
  search: provider.search,
  deadEnd: (empty: string, query: string) =>
    isProseQuery(empty) && query.startsWith(empty)
})

const MentionSearch: EditorServices["MentionSearch"] = ({
  query,
  children
}) => {
  const scope = useMentionScope()
  const orgSlug = scope?.orgSlug ?? ""
  const slug = scope?.slug ?? ""
  const members = scope?.members
  const involved = scope?.involved
  const people = useMemo(
    () => userProvider({ orgSlug, slug, members, involved }),
    [orgSlug, slug, members, involved]
  )
  const tickets = useMemo(
    () => ticketProvider({ orgSlug, slug }),
    [orgSlug, slug]
  )
  const peopleResults = usePagedSearch(
    useMemo(() => searchSource(people), [people]),
    query
  )
  const ticketResults = usePagedSearch(
    useMemo(() => searchSource(tickets), [tickets]),
    query
  )
  return children({
    people: { provider: people, results: peopleResults },
    tickets: { provider: tickets, results: ticketResults }
  })
}

const idleDoc = Atom.make(AsyncResult.success<Doc | null>(null))

// The scope's docs whose title holds the query, those starting with it
// first. The list loads once "[[" is typed. After a "#" ("Runbook#ste"),
// the headings of the first doc the title finds, those holding what
// follows.
const DocLinks: EditorServices["DocLinks"] = ({ query, children }) => {
  const scope = useMentionScope()
  const orgSlug = scope?.orgSlug ?? ""
  const slug = scope?.slug ?? ""
  const result = useAtomValue(
    query === null || orgSlug === ""
      ? idleDocs
      : orgDocsFor(orgDocsRequest(orgSlug))
  )
  const docs = (AsyncResult.isSuccess(result) ? result.value.docs : []).filter(
    (doc) => projectOf(doc.space) === (slug === "" ? null : slug)
  )
  const hash = (query ?? "").indexOf("#")
  const needle = (hash === -1 ? (query ?? "") : (query ?? "").slice(0, hash))
    .trim()
    .toLowerCase()
  const at = (title: string) => title.toLowerCase().indexOf(needle)
  const found = docs
    .filter((doc) => at(doc.title) !== -1)
    .toSorted((a, b) => Number(at(a.title) !== 0) - Number(at(b.title) !== 0))
  const target = hash === -1 ? undefined : found[0]
  const opening: Atom.Atom<AsyncResult.AsyncResult<Doc | null, unknown>> =
    target === undefined
      ? idleDoc
      : orgDocFor(orgDocRequest(orgSlug, target.id))
  const opened = useAtomValue(opening)
  const hrefOf = (id: string) => docPath(orgSlug, id)
  if (target === undefined)
    return children(
      found.map((doc) => ({
        id: doc.id,
        title: doc.title,
        heading: null,
        href: hrefOf(doc.id)
      }))
    )
  const content = AsyncResult.isSuccess(opened) ? opened.value?.content : null
  const wanted = (query ?? "")
    .slice(hash + 1)
    .trim()
    .toLowerCase()
  return children(
    markdownHeadings(content ?? "")
      .filter((heading) => heading.text.toLowerCase().includes(wanted))
      .map((heading) => ({
        id: `${target.id}#${heading.anchor}`,
        title: target.title,
        heading: heading.text,
        href: `${hrefOf(target.id)}#${heading.anchor}`
      }))
  )
}

const AttachmentUpload: EditorServices["AttachmentUpload"] = ({
  target,
  children
}) => {
  const mount = useId()
  const upload = useAtomSet(
    uploadAttachment(
      uploadAttachmentRequest(
        target.orgSlug,
        target.slug,
        mount,
        target.docSpace
      )
    ),
    { mode: "promiseExit" }
  )

  return children(upload)
}

const LinkPreview: EditorServices["LinkPreview"] = ({ url, children }) =>
  children(useLinkPreview(url))

const FigmaLinks: EditorServices["FigmaLinks"] = ({ target, children }) => {
  const atom = figmaTicketLinksAtom(
    figmaTicketLinksRequest(target.orgSlug, target.slug, target.ticketId)
  )
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  return children({
    links: AsyncResult.isSuccess(result) ? result.value : null,
    refresh
  })
}

type ProjectScope = Readonly<{ orgSlug: string; slug: string }>

// The project's statuses and the org's people, for a ticket's chip or row.
function useTicketMeta(scope: ProjectScope) {
  const statuses = useAtomValue(
    statusesFor(statusesRequest(scope.orgSlug, scope.slug))
  )
  const people = useAtomValue(orgMembers(orgRequest(scope.orgSlug)))
  return {
    statuses: AsyncResult.isSuccess(statuses) ? statuses.value : [],
    members: AsyncResult.isSuccess(people) ? people.value.members : []
  }
}

// A ticket's status (the project's own statuses) and first assignee
// (anyone in the org), as its chip and row show them.
const chipView = (ticket: Ticket, meta: ReturnType<typeof useTicketMeta>) => {
  const status = statusMetaFor(ticket.status, meta.statuses)
  const assigneeId = ticket.assignees[0]
  const person = meta.members.find((member) => member.userId === assigneeId)
  return {
    title: ticket.title,
    status: { label: status.label, icon: status.icon, color: status.color },
    priority: {
      label: PRIORITY_LABELS[ticket.priority](),
      icon: PRIORITY_META[ticket.priority].icon,
      className: PRIORITY_META[ticket.priority].className
    },
    assignee:
      assigneeId === undefined
        ? null
        : {
            id: assigneeId,
            name: person?.name ?? null,
            email: person?.email ?? null,
            image: person?.image ?? null
          },
    archived: ticket.archivedAt !== null
  } satisfies TicketChipView
}

const TicketChip: EditorServices["TicketChip"] = ({
  ticketId,
  scope,
  children
}) => {
  const summary = useAtomValue(
    ticketSummary(ticketSummaryRequest(scope.orgSlug, scope.slug, ticketId))
  )
  const meta = useTicketMeta(scope)
  if (!AsyncResult.isSuccess(summary) || summary.value === null)
    return children(null)
  return children(chipView(summary.value, meta))
}

const LIST_ROWS = 10

const decodeBacklogSearch = Schema.decodeUnknownOption(BacklogSearch)

// The project and filters of a link to this app's backlog, or null.
function backlogOf(url: string) {
  const target = ticketListTarget(url)
  if (target === null || target.origin !== window.location.origin) return null
  const search = decodeBacklogSearch(parseSearch(target.search))
  if (Option.isNone(search)) return null
  const backlogUrl = `${target.origin}${projectPath(target)}/backlog`
  return {
    scope: { orgSlug: target.orgSlug, slug: target.slug },
    query: { ...ticketQueryFromSearch(search.value), cursor: undefined },
    href: `${projectPath(target)}/backlog${target.search}`,
    // The link with other filters. It keeps how the backlog shows them
    // (list or board, grouping), but not a saved view's name: the filters
    // are no longer that view's.
    urlFor: (next: TicketListQuery) =>
      `${backlogUrl}${stringifySearch({
        view: search.value.view,
        group: search.value.group,
        ...ticketSearchFromQuery(next),
        cursor: undefined
      })}`
  }
}

// A backlog link's first tickets, as the backlog filters them, live: any
// change to the project's tickets refreshes the list.
const TicketList: EditorServices["TicketList"] = ({
  url,
  onUrlChange,
  children
}) => {
  const backlog = backlogOf(url)
  if (backlog === null) return children({ kind: "link" })
  return (
    <ProjectContext
      value={projectRequest(backlog.scope.orgSlug, backlog.scope.slug)}
    >
      <BacklogTickets backlog={backlog} onUrlChange={onUrlChange}>
        {children}
      </BacklogTickets>
    </ProjectContext>
  )
}

function BacklogTickets({
  backlog,
  onUrlChange,
  children
}: Readonly<{
  backlog: NonNullable<ReturnType<typeof backlogOf>>
  onUrlChange: ((url: string) => void) | null
  children: (value: TicketListView) => ReactNode
}>) {
  const { scope } = backlog
  const result = useAtomValue(
    query("tickets", "list", {
      params: scope,
      query: backlog.query,
      reactivityKeys: [
        Keys.ticketLists(projectScope(scope.orgSlug, scope.slug)),
        Keys.orgMembers(scope.orgSlug)
      ]
    })
  )
  const detail = useAtomValue(
    project(projectRequest(scope.orgSlug, scope.slug))
  )
  const meta = useTicketMeta(scope)
  // While other filters load, the list keeps the tickets it shows.
  const current = AsyncResult.isSuccess(result) ? result.value : null
  const [shown, setShown] = useState(current)
  if (current !== null && current !== shown) setShown(current)
  const page = current ?? shown
  if (page === null) return children({ kind: "link" })
  const rows = page.items
  return children({
    kind: "tickets",
    href: backlog.href,
    tickets: rows.slice(0, LIST_ROWS).map(({ ticket }) => ({
      ticketId: ticket.id,
      href: `${projectPath(scope)}/tickets/${encodeURIComponent(ticket.id)}`,
      view: chipView(ticket, meta)
    })),
    more: rows.length > LIST_ROWS || page.nextCursor !== null,
    filters:
      onUrlChange === null || !AsyncResult.isSuccess(detail) ? null : (
        <TicketFilterBar
          query={backlog.query}
          onQueryChange={(next) => onUrlChange(backlog.urlFor(next))}
          members={detail.value.members}
          estimation={detail.value.estimation}
        />
      )
  })
}

const renderPdf = (url: string) =>
  import("./lexical/pdfSpread").then(({ renderPdfSpread }) =>
    renderPdfSpread(url)
  )

const projectPath = (scope: Readonly<{ orgSlug: string; slug: string }>) =>
  `/orgs/${encodeURIComponent(scope.orgSlug)}/projects/${encodeURIComponent(scope.slug)}`

type RouteParams = Readonly<{ orgSlug?: string; slug?: string }>

export function AppEditorServices({
  children
}: Readonly<{ children: ReactNode }>) {
  const router = useRouter()
  const services = useMemo(
    () =>
      ({
        navigate: (href) => void router.navigate({ href }),
        MentionSearch,
        mentionHref: {
          user: (scope) =>
            scope.slug === ""
              ? `/settings/orgs/${encodeURIComponent(scope.orgSlug)}/members`
              : `/settings${projectPath(scope)}/team`,
          ticket: (scope, ticketId) =>
            `${projectPath(scope)}/tickets/${encodeURIComponent(ticketId)}`
        },
        renderTicketPreview: (ticketId, scope) => (
          <TicketPreviewBody ticketId={ticketId} scope={scope} interactive />
        ),
        renderCommentPreview: (ticketId, commentId, scope) => (
          <CommentPreviewBody
            ticketId={ticketId}
            commentId={commentId}
            scope={scope}
          />
        ),
        TicketChip,
        TicketList,
        LinkPreview,
        DocLinks,
        AttachmentUpload,
        FigmaLinks,
        openBlockGallery: () => {
          const params: RouteParams = router.state.matches.at(-1)?.params ?? {}
          if (params.orgSlug === undefined) return
          if (params.slug === undefined)
            void router.navigate({
              to: "/settings/orgs/$orgSlug/types/sections",
              params: { orgSlug: params.orgSlug }
            })
          else
            void router.navigate({
              to: "/settings/orgs/$orgSlug/projects/$slug/types/sections",
              params: { orgSlug: params.orgSlug, slug: params.slug }
            })
        },
        renderPdf
      }) satisfies EditorServices,
    [router]
  )
  return (
    <EditorServicesProvider services={services}>
      {children}
    </EditorServicesProvider>
  )
}
