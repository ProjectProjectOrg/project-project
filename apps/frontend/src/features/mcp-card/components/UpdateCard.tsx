import type { TicketDetail } from "@pp/shared"
import { ChevronRight, SquareCheck, type IconType } from "@pp/ui/icons"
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
import { TicketChange } from "../lib/ticketChanges"
import { taskProgress } from "../lib/toolResult"
import { TicketDetails, TicketFrame } from "./TicketCard"

const SHOWN_CHANGES = 3

export function UpdateCard({
  ticket,
  changes,
  scope,
  lookups
}: Readonly<{
  ticket: TicketDetail
  changes: ReadonlyArray<TicketChange>
  scope: Scope | null
  lookups: Lookups
}>) {
  const [open, setOpen] = useState(false)
  const hidden = changes.length - SHOWN_CHANGES
  return (
    <TicketFrame id={ticket.id} scope={scope}>
      <div className="space-y-1.5">
        <ul className="space-y-1 text-body-compact text-muted-foreground">
          {(open ? changes : changes.slice(0, SHOWN_CHANGES)).map(
            (change, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the changes never reorder
              <li key={index} className="flex flex-wrap items-center gap-x-1.5">
                <ChangeLine change={change} ticket={ticket} lookups={lookups} />
              </li>
            )
          )}
          {!open && hidden > 0 && (
            <li className="text-caption">
              {m.tickets_card_change_more({ count: hidden })}
            </li>
          )}
        </ul>
        <button
          type="button"
          aria-expanded={open}
          className="flex max-w-full items-start gap-1 text-left text-caption text-muted-foreground transition-[color,scale] duration-100 hover:text-foreground active:scale-[0.97]"
          onClick={() => setOpen(!open)}
        >
          <ChevronRight
            className={cn(
              "mt-0.5 size-3 shrink-0 transition-transform duration-150",
              open && "rotate-90"
            )}
            strokeWidth={1.75}
          />
          <span className={cn("min-w-0", !open && "truncate")}>
            {ticket.title}
          </span>
        </button>
      </div>
      {open && <TicketDetails ticket={ticket} lookups={lookups} />}
    </TicketFrame>
  )
}

function ChangeLine({
  change,
  ticket,
  lookups
}: Readonly<{
  change: TicketChange
  ticket: TicketDetail
  lookups: Lookups
}>) {
  return TicketChange.$match(change, {
    Status: ({ slug }) => {
      const status = statusMetaFor(slug, lookups.statuses)
      return (
        <>
          {m.tickets_card_change_status()}
          <Value
            icon={status.icon}
            iconClassName={status.className}
            iconColor={status.color}
          >
            {status.label}
          </Value>
        </>
      )
    },
    Priority: ({ priority }) => (
      <>
        {m.tickets_card_change_set({
          field: m.tickets_activity_field_priority()
        })}
        <Value
          icon={PRIORITY_META[priority].icon}
          iconClassName={PRIORITY_META[priority].className}
        >
          {PRIORITY_LABELS[priority]()}
        </Value>
      </>
    ),
    Assigned: ({ ids }) => (
      <>
        {m.tickets_card_change_assigned()}
        <People ids={ids} lookups={lookups} />
      </>
    ),
    Unassigned: ({ ids }) => (
      <>
        {m.tickets_card_change_unassigned()}
        <People ids={ids} lookups={lookups} />
      </>
    ),
    Checked: ({ tasks }) => (
      <>
        {m.tickets_card_change_checked()}
        <Value icon={SquareCheck}>
          {tasks.length === 1
            ? tasks[0]
            : m.tickets_card_change_checked_count({ count: tasks.length })}
        </Value>
        <span className="text-caption">
          {m.tickets_card_change_progress(taskProgress(ticket.body))}
        </span>
      </>
    ),
    Field: ({ verb, value }) => (
      <>
        {verb}
        <Value>{value}</Value>
      </>
    ),
    Plain: ({ text }) => <span className="text-foreground">{text}</span>
  })
}

function Value({
  icon: Icon,
  iconClassName,
  iconColor,
  children
}: Readonly<{
  icon?: IconType
  iconClassName?: string
  iconColor?: string | null
  children: ReactNode
}>) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-foreground">
      {Icon !== undefined && (
        <Icon
          className={cn("size-3.5 shrink-0", iconClassName)}
          style={iconColor ? { color: iconColor } : undefined}
          strokeWidth={1.75}
        />
      )}
      <span className="min-w-0 wrap-break-word">{children}</span>
    </span>
  )
}

function People({
  ids,
  lookups
}: Readonly<{ ids: ReadonlyArray<string>; lookups: Lookups }>) {
  if (lookups.members.length === 0) return null
  return ids.map((id) => {
    const [member] = resolveAssignees([id], lookups.members)
    return (
      <span key={id} className="inline-flex items-center gap-1 text-foreground">
        {member !== undefined && <MemberAvatar member={member} size={16} />}
        {member?.name || member?.email || m.tickets_activity_actor_unknown()}
      </span>
    )
  })
}
