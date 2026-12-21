import { isEpic } from "@pp/shared"
import type { Ticket } from "@pp/shared"
import type { MentionCandidate } from "@pp/ui/editor/mentions/registry"
import * as Effect from "effect/Effect"
import * as Atom from "effect/reactivity/Atom"

import {
  ticketPage,
  ticketPageRequest
} from "@/features/tickets/atoms/ticketPages"
import { EpicSeparator } from "@/features/tickets/components/ticket-list/EpicLabel"
import { m } from "@/paraglide/messages"

import { MentionSearchFailed } from "./errors"
import type { MentionPage, SearchableMentionProvider } from "./searchable"

const NO_PAGE: MentionPage = { items: [], nextCursor: null }

const toCandidate = (ticket: Ticket) =>
  isEpic(ticket.parent)
    ? ({
        id: ticket.id,
        label: ticket.title,
        secondary: ticket.parent.title
      } satisfies MentionCandidate)
    : ({ id: ticket.id, label: ticket.title } satisfies MentionCandidate)

// Search sorts its matches like the ticket list, so "AV-1" would list
// AV-10 to AV-19 before AV-1 itself: a ticket whose key is the query leads.
const exactKeyFirst = (
  items: ReadonlyArray<MentionCandidate>,
  query: string
) => {
  const key = query.trim().toUpperCase()
  const exact = items.find((item) => item.id.toUpperCase() === key)
  return exact === undefined
    ? items
    : [exact, ...items.filter((item) => item !== exact)]
}

export const ticketProvider = (
  scope: Readonly<{
    orgSlug: string
    slug: string
  }>
) =>
  ({
    type: "ticket",
    search: (query, cursor) => {
      if (!scope.orgSlug || !scope.slug) return Effect.succeed(NO_PAGE)
      return Effect.gen(function* () {
        const page = yield* Atom.getResult(
          ticketPage(
            ticketPageRequest(scope.orgSlug, scope.slug, query, cursor)
          )
        )
        const items = page.items.map((row) => toCandidate(row.ticket))
        return {
          items: cursor === null ? exactKeyFirst(items, query) : items,
          nextCursor: page.nextCursor
        }
      }).pipe(Effect.mapError(() => new MentionSearchFailed()))
    },
    heading: () => m.tickets_mention_tickets_heading(),
    failed: () => m.tickets_mention_tickets_failed(),
    renderRow: (candidate) => (
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-(--row-key-width) shrink-0 whitespace-nowrap tabular-nums">
          {candidate.id}
        </span>
        <span className="truncate text-muted-foreground">
          {candidate.secondary && (
            <>
              <span className="text-muted-foreground">
                {candidate.secondary}
              </span>
              <EpicSeparator />
            </>
          )}
          {candidate.label}
        </span>
      </div>
    )
  }) satisfies SearchableMentionProvider
