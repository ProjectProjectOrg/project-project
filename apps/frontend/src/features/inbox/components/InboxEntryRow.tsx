import { useAtomValue } from "@effect/atom-react"
import type { ExcerptPart, InboxEntry, ProjectStatus } from "@pp/shared"
import { Avatar, AvatarFallback } from "@pp/ui/avatar"
import { AtSign, Unlink, UserPlus } from "@pp/ui/icons"
import { Inbox } from "@pp/ui/inbox"
import { ItemLink } from "@pp/ui/item-link"
import { TicketKey } from "@pp/ui/ticket-key"
import { Link } from "@tanstack/react-router"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { memo, type ReactNode } from "react"

import type { InboxRequest } from "@/features/inbox/atoms/inbox"
import { InboxActorMark } from "@/features/inbox/components/InboxActorMark"
import { InboxEntryMenu } from "@/features/inbox/components/InboxEntryMenu"
import { compactAge } from "@/features/inbox/lib/age"
import { actorName, eventSummary } from "@/features/inbox/lib/describe"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { statusLabelFor } from "@/features/tickets/lib/ticketMeta"
import { dateLocale } from "@/lib/dateLocale"
import { useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

const NO_STATUSES: ReadonlyArray<ProjectStatus> = []

const reasonGlyphs = {
  mentioned: <AtSign strokeWidth={2} />,
  assigned: <UserPlus strokeWidth={2} />,
  updates: undefined
} satisfies Record<InboxEntry["kind"], ReactNode>

export const reasonGlyph = (entry: InboxEntry) => reasonGlyphs[entry.kind]

export function InboxEntryMark({ entry }: Readonly<{ entry: InboxEntry }>) {
  return entry.latest.kind === "unblocked" ? (
    <Avatar aria-hidden className="size-7">
      <AvatarFallback>
        <Unlink className="size-3.5" strokeWidth={2} />
      </AvatarFallback>
    </Avatar>
  ) : (
    <InboxActorMark actor={entry.actor} />
  )
}

const entryActor = (entry: InboxEntry) =>
  entry.latest.kind === "unblocked"
    ? m.inbox_unblocked_by_label({ ticket: entry.latest.by })
    : actorName(entry.actor)

function Excerpt({ parts }: Readonly<{ parts: ReadonlyArray<ExcerptPart> }>) {
  return parts.map((part, index) =>
    part.kind === "text" ? (
      // oxlint-disable-next-line react/no-array-index-key -- excerpt parts have no identity of their own and never reorder
      <span key={index}>{part.text}</span>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- excerpt parts have no identity of their own and never reorder
      <Inbox.Mention key={index}>@{part.handle}</Inbox.Mention>
    )
  )
}

export function InboxEntryMessage({
  orgSlug,
  entry
}: Readonly<{ orgSlug: string; entry: InboxEntry }>) {
  const now = useNow()
  const statuses = useAtomValue(
    statusesFor(statusesRequest(orgSlug, entry.ticket.projectSlug))
  )
  const label = (status: string) =>
    statusLabelFor(
      status,
      AsyncResult.isSuccess(statuses) ? statuses.value : NO_STATUSES
    )
  const said = entry.excerpt !== null && entry.excerpt.length > 0
  const headline =
    entry.latest.kind === "unblocked" ? (
      <>
        <Inbox.Actor>{m.inbox_unblocked_by()}</Inbox.Actor>
        <TicketKey value={entry.latest.by} />
      </>
    ) : (
      <>
        <Inbox.Actor>{actorName(entry.actor)}</Inbox.Actor>
        {said && entry.excerpt !== null ? (
          <Inbox.Summary kind="said">
            <Excerpt parts={entry.excerpt} />
          </Inbox.Summary>
        ) : (
          <Inbox.Summary kind="event">
            {eventSummary(entry, label)}
          </Inbox.Summary>
        )}
      </>
    )
  return (
    <Inbox.Message>
      <Inbox.Text>{headline}</Inbox.Text>
      {entry.eventCount > 1 ? (
        <Inbox.Count>
          {m.inbox_more({ count: entry.eventCount - 1 })}
        </Inbox.Count>
      ) : null}
      <Inbox.Time>
        <time dateTime={entry.latestAt.toISOString()}>
          {compactAge(
            entry.latestAt,
            now,
            dateLocale(),
            m.common_time_just_now()
          )}
        </time>
      </Inbox.Time>
    </Inbox.Message>
  )
}

export const InboxEntryRow = memo(function InboxEntryRow({
  req,
  entry,
  resolved,
  selected
}: Readonly<{
  req: InboxRequest
  entry: InboxEntry
  resolved: boolean
  selected: boolean
}>) {
  const { orgSlug } = req.params
  const actor = entryActor(entry)
  const unread = entry.state === "unread"
  const labelArgs = {
    actor,
    key: entry.ticket.id,
    title: entry.ticket.title
  }
  return (
    <Inbox.Row unread={unread} selected={selected}>
      <ItemLink
        render={
          <Link
            to="/orgs/$orgSlug/inbox"
            params={{ orgSlug }}
            search={{ entry: entry.id }}
          />
        }
        aria-current={selected ? "true" : undefined}
        aria-label={
          unread
            ? m.inbox_entry_label_unread(labelArgs)
            : m.inbox_entry_label(labelArgs)
        }
      />
      <Inbox.Avatar reason={reasonGlyph(entry)}>
        <InboxEntryMark entry={entry} />
      </Inbox.Avatar>
      <InboxEntryMessage orgSlug={orgSlug} entry={entry} />
      <Inbox.Ticket>
        {resolved ? <Inbox.Resolved>{m.inbox_cleared()}</Inbox.Resolved> : null}
        <TicketKey value={entry.ticket.id} />
        <Inbox.Title>{entry.ticket.title}</Inbox.Title>
      </Inbox.Ticket>
      <InboxEntryMenu req={req} entry={entry} />
    </Inbox.Row>
  )
})
