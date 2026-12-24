import type {
  Ticket,
  TicketId,
  TicketTextHit,
  TicketTextSnippet
} from "@pp/shared"
import { cn } from "@pp/ui/lib/utils"
import { MemberAvatar } from "@pp/ui/member-avatar"
import { type ReactNode, useState } from "react"

import { resolveAssignees } from "@/features/tickets/lib/assignees"
import {
  PRIORITY_LABELS,
  PRIORITY_META
} from "@/features/tickets/lib/priorityMeta"
import { statusMetaFor } from "@/features/tickets/lib/ticketMeta"
import { m } from "@/paraglide/messages"

import type { Lookups } from "../hooks/useLookups"
import type { Scope } from "../hooks/useToolCall"
import { openTicket } from "../lib/openTicket"
import { Frame } from "./Frame"
import { WorkOnButton } from "./WorkOnButton"

const COLLAPSED_ROWS = 8

type ListProps = Readonly<{ scope: Scope | null; lookups: Lookups }>

export function TicketListCard({
  tickets,
  more,
  scope,
  lookups
}: ListProps & Readonly<{ tickets: ReadonlyArray<Ticket>; more: boolean }>) {
  return (
    <Rows
      more={more}
      rows={tickets.map((ticket) => {
        const priority = PRIORITY_META[ticket.priority]
        const PriorityIcon = priority.icon
        return (
          <TicketRow
            key={ticket.id}
            id={ticket.id}
            title={ticket.title}
            status={ticket.status}
            scope={scope}
            lookups={lookups}
            trailing={
              <>
                <PriorityIcon
                  role="img"
                  aria-label={PRIORITY_LABELS[ticket.priority]()}
                  className={cn("size-3.5", priority.className)}
                  strokeWidth={1.75}
                />
                {resolveAssignees(ticket.assignees, lookups.members)
                  .slice(0, 2)
                  .map((member) => (
                    <MemberAvatar key={member.id} member={member} size={20} />
                  ))}
              </>
            }
          />
        )
      })}
    />
  )
}

export function SearchCard({
  hits,
  scope,
  lookups
}: ListProps & Readonly<{ hits: ReadonlyArray<TicketTextHit> }>) {
  return (
    <Rows
      more={false}
      rows={hits.map((hit) => (
        <TicketRow
          key={hit.id}
          id={hit.id}
          title={hit.title}
          status={hit.status}
          scope={scope}
          lookups={lookups}
          below={
            hit.match.where === "title" ? undefined : (
              <p className="line-clamp-2 text-caption text-muted-foreground">
                {hit.match.where === "comment" && (
                  <span className="text-foreground">{hit.match.author}: </span>
                )}
                <Snippet snippet={hit.match.snippet} />
              </p>
            )
          }
        />
      ))}
    />
  )
}

function Rows({
  rows,
  more
}: Readonly<{ rows: ReadonlyArray<ReactNode>; more: boolean }>) {
  const [expanded, setExpanded] = useState(false)
  const hidden = rows.length - COLLAPSED_ROWS
  return (
    <Frame
      label={
        more || rows.length === 0
          ? undefined
          : m.tickets_card_count({ count: rows.length })
      }
    >
      {rows.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          {m.tickets_card_list_empty()}
        </p>
      ) : (
        <ul className="-mx-2 -my-1">
          {expanded ? rows : rows.slice(0, COLLAPSED_ROWS)}
        </ul>
      )}
      {hidden > 0 && (
        <button
          type="button"
          className="text-caption text-foreground transition-transform duration-100 hover:underline active:scale-[0.97]"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? m.tickets_card_show_less()
            : m.tickets_card_show_count_more({ count: hidden })}
        </button>
      )}
      {more && (
        <p className="text-caption text-muted-foreground">
          {m.tickets_card_list_next_page()}
        </p>
      )}
    </Frame>
  )
}

function TicketRow({
  id,
  title,
  status,
  scope,
  lookups,
  trailing,
  below
}: ListProps &
  Readonly<{
    id: TicketId
    title: string
    status: string
    trailing?: ReactNode
    below?: ReactNode
  }>) {
  const meta = statusMetaFor(status, lookups.statuses)
  const StatusIcon = meta.icon
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <StatusIcon
          role="img"
          aria-label={meta.label}
          className={cn("size-3.5 shrink-0", meta.className)}
          style={meta.color ? { color: meta.color } : undefined}
          strokeWidth={1.75}
        />
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {id}
        </span>
        <span className="min-w-0 flex-1 truncate text-body">{title}</span>
        {trailing !== undefined && (
          <span className="flex shrink-0 items-center gap-1.5">{trailing}</span>
        )}
      </span>
      {below !== undefined && <span className="block pl-5.5">{below}</span>}
    </>
  )
  return (
    <li className="flex items-start gap-1">
      {scope === null ? (
        <div className="min-w-0 flex-1 space-y-0.5 px-2 py-1.5">{content}</div>
      ) : (
        <button
          type="button"
          className="block min-w-0 flex-1 space-y-0.5 rounded-md px-2 py-1.5 text-left transition-[background-color,scale] hover:bg-hover active:scale-[0.97]"
          onClick={() => openTicket(scope, id)}
        >
          {content}
        </button>
      )}
      <span className="mt-0.5 shrink-0">
        <WorkOnButton id={id} />
      </span>
    </li>
  )
}

function Snippet({ snippet }: Readonly<{ snippet: TicketTextSnippet }>) {
  const parts: Array<ReactNode> = []
  let at = 0
  for (const [start, end] of snippet.ranges) {
    if (start > at) parts.push(snippet.text.slice(at, start))
    parts.push(
      <mark key={start} className="rounded-xs bg-hover text-foreground">
        {snippet.text.slice(start, end)}
      </mark>
    )
    at = end
  }
  parts.push(snippet.text.slice(at))
  return parts
}
