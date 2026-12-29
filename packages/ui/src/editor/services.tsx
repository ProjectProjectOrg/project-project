import type { TicketTarget } from "@pp/editor-schema/figma/figma-node"
import type { FigmaLinkMetadata, OrgDocSpaceKind, TicketId } from "@pp/shared"
import type * as Exit from "effect/Exit"
import { createContext, use, type ReactNode } from "react"

import type { RenderPdfPages } from "../components/attachment-tile"
import type { IconType } from "../components/icons"
import type { AvatarSubject } from "../components/member-avatar"
import type { LinkPreviewView } from "./links/link-favicon"
import type {
  MentionProvider,
  MentionResults,
  MentionScope
} from "./mentions/registry"

/*
 * What the editor needs from the app it runs in: data (mention search,
 * uploads, Figma links, link previews, PDF pages) and navigation. The app
 * provides it once, near its root (EditorServicesProvider); the gallery
 * provides sample data.
 */

// Where an upload goes: the project that owns it, or the space of a doc
// outside any project.
export type UploadTarget = Readonly<{
  orgSlug: string
  slug: string
  docSpace?: OrgDocSpaceKind
}>

export type UploadInput = Readonly<{
  file: File
  signal: AbortSignal
  onProgress: (fraction: number) => void
}>

export type UploadAttachment = (
  input: UploadInput
) => Promise<Exit.Exit<Readonly<{ url: string }>, unknown>>

export type FigmaLinks = Readonly<{
  links: ReadonlyArray<FigmaLinkMetadata> | null
  refresh: () => void
}>

export type MentionGroupSearch = Readonly<{
  provider: MentionProvider
  results: MentionResults
}>

export type MentionSearchResults = Readonly<{
  people: MentionGroupSearch
  tickets: MentionGroupSearch
}>

type DataComponent<Props, Value> = (
  props: Readonly<Props & { children: (value: Value) => ReactNode }>
) => ReactNode

// What a ticket mention shows, already resolved by the app: the chip uses
// its status and assignee; a ticket alone on its line shows as a row and
// adds the title and priority.
export type TicketChipView = Readonly<{
  title: string
  status: Readonly<{ label: string; icon: IconType; color: string | null }>
  priority: Readonly<{ label: string; icon: IconType; className: string }>
  assignee: AvatarSubject | null
  archived: boolean
}>

// What a backlog link alone on its line shows: the first tickets its
// filters match, live, the backlog it opens, and the backlog's filter menu
// for it (null in a doc that can't be edited). "link" while it loads, or
// when it isn't a list the app can show (another app or org, or it
// failed): it stays the link.
export type TicketListView =
  | Readonly<{ kind: "link" }>
  | Readonly<{
      kind: "tickets"
      href: string
      tickets: ReadonlyArray<
        Readonly<{ ticketId: TicketId; href: string; view: TicketChipView }>
      >
      more: boolean
      filters: ReactNode
    }>

// A doc "[[" can link to, or a heading in one ("[[Runbook#steps"), linked
// at its anchor.
export type DocLink = Readonly<{
  id: string
  title: string
  heading: string | null
  href: string
}>

export type EditorServices = Readonly<{
  // Follows an in-app link without a page load.
  navigate: (href: string) => void
  // Mentions: people and tickets matching what follows "@" (null while no
  // menu is open), in the mention scope around the editor.
  MentionSearch: DataComponent<{ query: string | null }, MentionSearchResults>
  // Where a mention chip links to.
  mentionHref: Readonly<{
    user: (scope: MentionScope, userId: string) => string
    ticket: (
      scope: Readonly<{ orgSlug: string; slug: string }>,
      ticketId: TicketId
    ) => string
  }>
  // What a ticket mention's hover card shows: its content only; the chip
  // draws the card (HoverCard, 20rem, 12px padding).
  renderTicketPreview: (
    ticketId: TicketId,
    scope: Readonly<{ orgSlug: string; slug: string }>
  ) => ReactNode
  // A ticket mention's live status and assignee; null while loading, or
  // when the ticket is gone or out of reach (the chip shows its key alone).
  TicketChip: DataComponent<
    {
      ticketId: TicketId
      scope: Readonly<{ orgSlug: string; slug: string }>
    },
    TicketChipView | null
  >
  // The tickets a backlog link lists (ticket-list-node.ts), from its URL.
  // Changing its filters gives the link they make (onUrlChange, null when
  // the doc can't be edited).
  TicketList: DataComponent<
    { url: string; onUrlChange: ((url: string) => void) | null },
    TicketListView
  >
  // What a comment mention's hover card shows, content only. The chip links to the ticket's page with the comment id as its #hash.
  renderCommentPreview: (
    ticketId: TicketId,
    commentId: string,
    scope: Readonly<{ orgSlug: string; slug: string }>
  ) => ReactNode
  LinkPreview: DataComponent<{ url: string }, LinkPreviewView>
  // Docs in the mention scope's project whose title matches what follows
  // "[[" (query null while no menu is open), best first.
  DocLinks: DataComponent<{ query: string | null }, ReadonlyArray<DocLink>>
  AttachmentUpload: DataComponent<{ target: UploadTarget }, UploadAttachment>
  FigmaLinks: DataComponent<{ target: TicketTarget }, FigmaLinks>
  // Opens the block library (the slash menu's "Browse blocks").
  openBlockGallery: () => void
  // A PDF's first pages, for its tile (the app's pdf.js).
  renderPdf?: RenderPdfPages
}>

const ServicesContext = createContext<EditorServices | null>(null)

export function EditorServicesProvider({
  services,
  children
}: Readonly<{ services: EditorServices; children: ReactNode }>) {
  return <ServicesContext value={services}>{children}</ServicesContext>
}

export function useEditorServices() {
  const services = use(ServicesContext)
  if (services === null)
    throw new Error("The editor needs an EditorServicesProvider around it.")
  return services
}
