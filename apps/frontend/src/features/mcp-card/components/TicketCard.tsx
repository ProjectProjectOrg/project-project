import {
  finishedStatusSlugs,
  type TicketDetail,
  type TicketId
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { ArrowUpRight, GitBranch, Square, SquareCheck } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { MemberAvatar } from "@pp/ui/member-avatar"
import { ProgressCount } from "@pp/ui/progress-count"
import { TicketKey } from "@pp/ui/ticket-key"
import { type ReactNode, useLayoutEffect, useRef, useState } from "react"

import {
  PULL_REQUEST_LOOKS,
  pullRequestKind
} from "@/features/sprints/components/gitLooks"
import { BlockedLine } from "@/features/tickets/components/BlockedLine"
import { resolveAssignees } from "@/features/tickets/lib/assignees"
import {
  PRIORITY_LABELS,
  PRIORITY_META
} from "@/features/tickets/lib/priorityMeta"
import { openBlockers } from "@/features/tickets/lib/relationGroups"
import { statusMetaFor } from "@/features/tickets/lib/ticketMeta"
import { m } from "@/paraglide/messages"

import type { Lookups } from "../hooks/useLookups"
import type { Scope } from "../hooks/useToolCall"
import { DescriptionLine, descriptionLines } from "../lib/description"
import { openTicket } from "../lib/openTicket"
import { taskProgress } from "../lib/toolResult"
import { Frame } from "./Frame"
import { WorkOnButton } from "./WorkOnButton"

export function TicketFrame({
  id,
  scope,
  actions,
  children
}: Readonly<{
  id: TicketId
  scope: Scope | null
  actions?: ReactNode
  children: ReactNode
}>) {
  return (
    <Frame
      label={<TicketKey value={id} />}
      actions={
        <>
          {actions}
          {scope !== null && (
            <Button
              variant="ghost"
              size="square-7"
              aria-label={m.tickets_card_open()}
              title={m.tickets_card_open()}
              onClick={() => openTicket(scope, id)}
            >
              <ArrowUpRight className="size-4" />
            </Button>
          )}
        </>
      }
    >
      {children}
    </Frame>
  )
}

export function TicketCard({
  ticket,
  created,
  scope,
  lookups
}: Readonly<{
  ticket: TicketDetail
  created: boolean
  scope: Scope | null
  lookups: Lookups
}>) {
  return (
    <TicketFrame
      id={ticket.id}
      scope={scope}
      actions={<WorkOnButton id={ticket.id} />}
    >
      <h1 className="line-clamp-2 text-subtitle font-semibold">
        {ticket.title}
      </h1>
      <TicketDetails ticket={ticket} created={created} lookups={lookups} />
    </TicketFrame>
  )
}

export function TicketDetails({
  ticket,
  created = false,
  lookups
}: Readonly<{ ticket: TicketDetail; created?: boolean; lookups: Lookups }>) {
  return (
    <>
      <MetaRow ticket={ticket} created={created} lookups={lookups} />
      {lookups.statuses.length > 0 && (
        <BlockedLine
          blockers={openBlockers(
            ticket.relations,
            new Set(finishedStatusSlugs(lookups.statuses))
          )}
          statuses={lookups.statuses}
        />
      )}
      <Description body={ticket.body} />
      <GitRow ticket={ticket} />
    </>
  )
}

function Description({ body }: Readonly<{ body: string }>) {
  const lines = descriptionLines(body)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null || open) return undefined
    const observer = new ResizeObserver(() =>
      setOverflows(element.scrollHeight > element.clientHeight + 1)
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [open])
  if (lines.length === 0) return null
  return (
    <div className="space-y-1">
      <div
        ref={ref}
        className={cn(
          "space-y-1 text-caption text-muted-foreground",
          !open && "max-h-28 overflow-hidden",
          !open && overflows && "mask-b-from-50%"
        )}
      >
        {lines.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the lines never reorder, and a description can repeat a line
          <DescriptionRow key={index} line={line} />
        ))}
      </div>
      {(open || overflows) && (
        <button
          type="button"
          className="text-caption text-foreground transition-transform duration-100 hover:underline active:scale-[0.97]"
          onClick={() => setOpen(!open)}
        >
          {open ? m.tickets_card_show_less() : m.tickets_card_show_more()}
        </button>
      )}
    </div>
  )
}

function DescriptionRow({ line }: Readonly<{ line: DescriptionLine }>) {
  return DescriptionLine.$match(line, {
    Heading: ({ text }) => (
      <p className="pt-1 font-semibold text-foreground">{text}</p>
    ),
    Task: ({ done, text }) => {
      const Mark = done ? SquareCheck : Square
      return (
        <p className="flex gap-1.5">
          <Mark className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
          <span>{text}</span>
        </p>
      )
    },
    Bullet: ({ text }) => (
      <p className="flex gap-1.5">
        <span aria-hidden className="w-3.5 shrink-0 text-center">
          •
        </span>
        <span>{text}</span>
      </p>
    ),
    Text: ({ text }) => <p>{text}</p>
  })
}

function MetaRow({
  ticket,
  created,
  lookups
}: Readonly<{ ticket: TicketDetail; created: boolean; lookups: Lookups }>) {
  const status = statusMetaFor(ticket.status, lookups.statuses)
  const StatusIcon = status.icon
  const priority = PRIORITY_META[ticket.priority]
  const PriorityIcon = priority.icon
  const tasks = taskProgress(ticket.body)
  const assignees = resolveAssignees(ticket.assignees, lookups.members)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-caption whitespace-nowrap text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        {created && <span>{m.tickets_card_created_in()}</span>}
        <StatusIcon
          className={cn("size-3.5", status.className)}
          style={status.color ? { color: status.color } : undefined}
          strokeWidth={1.75}
        />
        <span>{status.label}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <PriorityIcon
          className={cn("size-3.5", priority.className)}
          strokeWidth={1.75}
        />
        <span>{PRIORITY_LABELS[ticket.priority]()}</span>
      </span>
      {tasks.total > 0 && (
        <ProgressCount
          done={tasks.done}
          total={tasks.total}
          label={m.tickets_card_tasks(tasks)}
        />
      )}
      {assignees.length > 0 && (
        <span className="ml-auto inline-flex items-center gap-1">
          {assignees.slice(0, 3).map((member) => (
            <MemberAvatar key={member.id} member={member} size={20} />
          ))}
        </span>
      )}
    </div>
  )
}

function GitRow({ ticket }: Readonly<{ ticket: TicketDetail }>) {
  const git = ticket.gitState
  if (ticket.branch === null) return null
  const look =
    git.tag === "pr_pending" ||
    git.tag === "pr_open" ||
    git.tag === "pr_merged" ||
    git.tag === "pr_closed"
      ? PULL_REQUEST_LOOKS[pullRequestKind(git)]
      : null
  const PrIcon = look?.icon
  return (
    <div className="flex min-w-0 items-center gap-3 text-caption text-muted-foreground">
      <span className="inline-flex min-w-0 items-center gap-1">
        <GitBranch className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span className="truncate tabular-nums">{ticket.branch}</span>
      </span>
      {look !== null && PrIcon !== undefined && ticket.pr !== null && (
        <span className="inline-flex shrink-0 items-center gap-1">
          <PrIcon className={cn("size-3.5", look.tone)} strokeWidth={1.75} />
          <span className="tabular-nums">#{ticket.pr}</span>
          <span>{look.label()}</span>
        </span>
      )}
    </div>
  )
}
