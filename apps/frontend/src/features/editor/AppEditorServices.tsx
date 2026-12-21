import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import type { Doc } from "@pp/shared"
import { markdownHeadings } from "@pp/ui/editor/heading-anchors"
import { isProseQuery } from "@pp/ui/editor/mentions/mention-trigger"
import { useMentionScope } from "@pp/ui/editor/mentions/scope"
import {
  EditorServicesProvider,
  type EditorServices
} from "@pp/ui/editor/services"
import { useRouter } from "@tanstack/react-router"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import { useId, useMemo, type ReactNode } from "react"

import {
  uploadAttachment,
  uploadAttachmentRequest
} from "@/features/attachments/atoms/attachments"
import {
  docFor,
  docRequest,
  docsFor,
  docsRequest,
  idleDocs
} from "@/features/docs/atoms/docs"
import {
  figmaTicketLinksAtom,
  figmaTicketLinksRequest
} from "@/features/figma/atoms/figma"
import { useLinkPreview } from "@/features/link-previews/hooks/useLinkPreview"
import { orgMembers, orgRequest } from "@/features/organizations/atoms/orgs"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import {
  ticketSummary,
  ticketSummaryRequest
} from "@/features/tickets/atoms/ticketSummary"
import {
  PRIORITY_LABELS,
  PRIORITY_META
} from "@/features/tickets/lib/priorityMeta"
import { statusMetaFor } from "@/features/tickets/lib/ticketMeta"
import { usePagedSearch } from "@/hooks/usePagedSearch"
import { deferredComponent } from "@/lib/deferredComponent"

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
    query === null || slug === ""
      ? idleDocs
      : docsFor(docsRequest(orgSlug, slug))
  )
  const docs = AsyncResult.isSuccess(result) ? result.value.docs : []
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
      : docFor(docRequest(orgSlug, slug, target.id))
  const opened = useAtomValue(opening)
  const hrefOf = (id: string) => `${projectPath({ orgSlug, slug })}/docs/${id}`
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
      uploadAttachmentRequest(target.orgSlug, target.slug, mount)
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

// A ticket chip's status (the project's own statuses) and first assignee
// (anyone in the org), from the ticket's summary.
const TicketChip: EditorServices["TicketChip"] = ({
  ticketId,
  scope,
  children
}) => {
  const summary = useAtomValue(
    ticketSummary(ticketSummaryRequest(scope.orgSlug, scope.slug, ticketId))
  )
  const statuses = useAtomValue(
    statusesFor(statusesRequest(scope.orgSlug, scope.slug))
  )
  const people = useAtomValue(orgMembers(orgRequest(scope.orgSlug)))
  if (!AsyncResult.isSuccess(summary) || summary.value === null)
    return children(null)
  const ticket = summary.value
  const status = statusMetaFor(
    ticket.status,
    AsyncResult.isSuccess(statuses) ? statuses.value : []
  )
  const assigneeId = ticket.assignees[0]
  const person = AsyncResult.isSuccess(people)
    ? people.value.members.find((member) => member.userId === assigneeId)
    : undefined
  return children({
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
          user: (scope) => `/settings${projectPath(scope)}/team`,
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
