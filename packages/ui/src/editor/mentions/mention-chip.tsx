import {
  parseCommentMentionId,
  parseTicketMentionId,
  TicketId,
  type MentionType
} from "@pp/shared"
import * as Schema from "effect/Schema"
import type { ReactElement, ReactNode } from "react"

import { Badge } from "../../components/badge"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger
} from "../../components/hover-card"
import { MessageSquare } from "../../components/icons"
import { ItemLink } from "../../components/item-link"
import {
  ListRow,
  ListRowTitle,
  listGridClassName
} from "../../components/list-row"
import { MemberAvatar } from "../../components/member-avatar"
import { StatusGlyph } from "../../components/status-glyph"
import { TicketKey } from "../../components/ticket-key"
import { cn } from "../../lib/utils"
import { useEditorServices, type TicketChipView } from "../services"
import { useInAppLink } from "../use-in-app-link"
import { useMentionScope } from "./scope"

const isTicketId = Schema.is(TicketId)

export function MentionChip({
  type,
  id,
  label,
  layout = "inline"
}: {
  type: MentionType
  id: string
  label: string
  // "row" for a ticket alone on its line: it shows as the ticket's row.
  layout?: "inline" | "row"
}) {
  const scope = useMentionScope()
  const linkRef = useInAppLink()
  const { mentionHref, renderTicketPreview, renderCommentPreview, TicketChip } =
    useEditorServices()
  if (type === "user") {
    const member = scope?.members?.find((m) => m.id === id)
    return (
      <Badge
        tone="blue"
        size="xs"
        render={
          scope ? (
            // oxlint-disable-next-line jsx-a11y/anchor-has-content, jsx-a11y/control-has-associated-label -- its content is the Badge it renders
            <a
              href={mentionHref.user(scope, id)}
              ref={linkRef}
              onMouseDown={(e) => e.preventDefault()}
            />
          ) : undefined
        }
        className="inline-chip pl-0.5"
        contentEditable={false}
      >
        {/* Their avatar stands in for the "@": small, so the name beside it
            carries who it is. */}
        <MemberAvatar
          member={member ?? { id, name: label, email: null, image: null }}
          size={16}
        />
        <span className="underline decoration-current/40 underline-offset-[0.18em]">
          {member?.name ?? label}
        </span>
      </Badge>
    )
  }

  // A comment mention points at a ticket too: its id is the ticket's plus
  // "/<comment id>".
  const comment = type === "comment" ? parseCommentMentionId(id) : null
  const target = type === "comment" ? comment : parseTicketMentionId(id)
  const ticketId = target?.ticketId
  if (!scope || target === null || !isTicketId(ticketId)) {
    return (
      <Badge
        tone="muted"
        size="xs"
        className="inline-chip tabular-nums"
        contentEditable={false}
      >
        {type === "comment" ? label : ticketId}
      </Badge>
    )
  }
  const ticketScope =
    target.projectSlug === null || target.projectSlug === scope.slug
      ? scope
      : { orgSlug: scope.orgSlug, slug: target.projectSlug }

  const href =
    comment === null
      ? mentionHref.ticket(ticketScope, ticketId)
      : `${mentionHref.ticket(ticketScope, ticketId)}#${encodeURIComponent(comment.commentId)}`

  // The ticket's peek is a hover card, drawn by the tooltip host like every
  // other hover, so it glides in from a tooltip and back. The chip stays a
  // link to the ticket (or the comment).
  const chip = (
    <span className="inline-chip inline-flex">
      <HoverCard>
        <HoverCardTrigger
          render={
            <Badge
              tone="muted"
              size="xs"
              className="tabular-nums"
              render={
                // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- its content is the Badge it renders
                <a
                  href={href}
                  ref={linkRef}
                  onMouseDown={(e) => e.preventDefault()}
                />
              }
            />
          }
          contentEditable={false}
        >
          {type === "comment" ? (
            <>
              <MessageSquare
                className="size-3"
                strokeWidth={1.75}
                aria-hidden
              />
              {ticketId}
            </>
          ) : (
            <TicketChip ticketId={ticketId} scope={ticketScope}>
              {(view) => <TicketChipBody ticketId={ticketId} view={view} />}
            </TicketChip>
          )}
        </HoverCardTrigger>
        <HoverCardContent className="w-80 p-3">
          {comment === null
            ? renderTicketPreview(ticketId, ticketScope)
            : renderCommentPreview(ticketId, comment.commentId, ticketScope)}
        </HoverCardContent>
      </HoverCard>
    </span>
  )
  if (type !== "ticket" || layout === "inline") return chip
  // Alone on its line, the ticket shows as its row, like in a ticket list;
  // the chip stands in while it loads, or when it's gone.
  return (
    <TicketChip ticketId={ticketId} scope={ticketScope}>
      {(view) =>
        view === null ? (
          chip
        ) : (
          <TicketRows>
            <TicketListRow
              ticketId={ticketId}
              view={view}
              link={
                // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- ItemLink labels it with the ticket
                <a
                  href={href}
                  ref={linkRef}
                  onMouseDown={(e) => e.preventDefault()}
                />
              }
            />
          </TicketRows>
        )
      }
    </TicketChip>
  )
}

// Ticket rows in the text, laid out as the ticket list's grid. The status
// glyph hangs on the text's edge: the rows reach out by their padding, gap
// and the glyph's inset in its cell, so the text around them lines up.
// `footer` goes under the rows, at the text's edge.
export function TicketRows({
  children,
  footer
}: Readonly<{ children: ReactNode; footer?: ReactNode }>) {
  // An inline-block filling its line, not a block: a list's bullet lines up
  // with the first row's text, and the line around it keeps a text line for
  // the cursor (prose.css). The cursor after it sits at the line's end, and
  // the rows are positioned, so they would paint over it: they stop a
  // cursor's width short of the end.
  return (
    <span data-ticket-row className="inline-block w-full pr-0.5 align-middle">
      <div
        className={cn(
          listGridClassName,
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- the row's edge to its status glyph
          "-ml-[calc(var(--list-pad-start)+var(--list-row-gap)+(var(--list-icon)-1rem)/2)] [--list-lead-gap:var(--list-row-gap)] [--list-lead:0px]"
        )}
        contentEditable={false}
      >
        {children}
      </div>
      {footer}
    </span>
  )
}

// The ticket list's row, from the same parts: status, priority, key, title
// and the first assignee with their name. No selection column.
export function TicketListRow({
  ticketId,
  view,
  link
}: Readonly<{ ticketId: TicketId; view: TicketChipView; link: ReactElement }>) {
  const Priority = view.priority.icon
  return (
    <ListRow
      link={<ItemLink render={link} aria-label={`${ticketId} ${view.title}`} />}
      status={
        <>
          <StatusGlyph icon={view.status.icon} color={view.status.color} />
          <span className="sr-only">{view.status.label}</span>
        </>
      }
      priority={
        <>
          <Priority
            aria-hidden
            className={cn("size-3.5", view.priority.className)}
            strokeWidth={1.75}
          />
          <span className="sr-only">{view.priority.label}</span>
        </>
      }
      ticketKey={<TicketKey value={ticketId} />}
      title={
        <ListRowTitle className={view.archived ? "line-through" : undefined}>
          {view.title}
        </ListRowTitle>
      }
      assignee={
        view.assignee === null ? undefined : (
          <span className="flex items-center gap-1.5 text-caption">
            <MemberAvatar member={view.assignee} size={20} />
            {firstName(view.assignee)}
          </span>
        )
      }
    />
  )
}

// A ticket chip reads "◔ AV-9 · Mira": its status, key and first assignee,
// live. Below 24px an avatar needs its name beside it, so the first name
// goes with it. Until the ticket loads, or when it's gone, the key stands
// alone; an archived ticket's key is struck through.
function TicketChipBody({
  ticketId,
  view
}: Readonly<{ ticketId: TicketId; view: TicketChipView | null }>) {
  if (view === null) return ticketId
  return (
    <>
      <StatusGlyph
        icon={view.status.icon}
        color={view.status.color}
        className="size-3.5"
      />
      <span className="sr-only">{view.status.label}</span>
      <span className={view.archived ? "line-through" : undefined}>
        {ticketId}
      </span>
      {view.assignee !== null && (
        <>
          <MemberAvatar member={view.assignee} size={16} />
          <span>{firstName(view.assignee)}</span>
        </>
      )}
    </>
  )
}

const firstName = (member: NonNullable<TicketChipView["assignee"]>) =>
  (member.name ?? member.email ?? "").split(/[\s@]/)[0]
