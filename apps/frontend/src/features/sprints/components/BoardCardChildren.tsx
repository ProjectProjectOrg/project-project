import { useAtomValue } from "@effect/atom-react"
import { hasSubTickets, type Ticket, type TicketId } from "@pp/shared"
import {
  BoardCardSubTicket,
  BoardCardSubTickets,
  BoardCardSubTicketsMore,
  BoardCardSubTicketsNote,
  subTicketsShown
} from "@pp/ui/board-card"
import { transitions } from "@pp/ui/lib/springs"
import { Link, useRouter } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { AnimatePresence, m as motion } from "motion/react"
import { useContext, useState } from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  childTickets,
  childTicketsRequest
} from "@/features/tickets/atoms/childTickets"
import { InListRow } from "@/features/tickets/components/ticket-list/inListRow"
import {
  StatusIcon,
  TicketStatusIcon
} from "@/features/tickets/components/ticket-marks/TicketStatusIcon"
import { useSubTicketsExpanded } from "@/features/tickets/hooks/useSubTicketsExpanded"
import { ticketHref } from "@/features/tickets/lib/ticketHref"
import type { TicketRow } from "@/features/tickets/lib/ticketRows"
import { m } from "@/paraglide/messages"
import { getLocale, type Locale } from "@/paraglide/runtime"

import { useOptionalBoardCardSettings } from "./BoardCardSettings"

const showMoreCache = new Map<string, string>()

const showMoreLabel = (count: number, locale = getLocale()) => {
  const key = `${locale}:${count}`
  let value = showMoreCache.get(key)
  if (value === undefined) {
    value = m.tickets_sub_tickets_show_more({ count }, { locale })
    showMoreCache.set(key, value)
  }
  return value
}

type Parent = Pick<Ticket, "id" | "subTicketCount" | "subTicketDoneCount">

function useHeightReveal() {
  const [animating, setAnimating] = useState(false)
  return {
    initial: { height: 0 },
    animate: { height: "auto" },
    exit: { height: 0 },
    transition: transitions.layout,
    onAnimationStart: () => setAnimating(true),
    onAnimationComplete: () => setAnimating(false),
    style: animating ? { pointerEvents: "none" as const } : undefined
  }
}

export function BoardCardChildren({ parent }: Readonly<{ parent: Parent }>) {
  if (!hasSubTickets(parent)) return null
  return <ParentBoardCardChildren parent={parent} />
}

function ParentBoardCardChildren({ parent }: Readonly<{ parent: Parent }>) {
  const settings = useOptionalBoardCardSettings()
  return settings === null ? (
    <StandaloneParentBoardCardChildren parent={parent} />
  ) : (
    <BoardCardChildrenReveal
      parent={parent}
      expanded={settings.expandedSubTickets}
    />
  )
}

function StandaloneParentBoardCardChildren({
  parent
}: Readonly<{ parent: Parent }>) {
  const [expandedByDefault] = useSubTicketsExpanded()
  return (
    <BoardCardChildrenReveal parent={parent} expanded={expandedByDefault} />
  )
}

function BoardCardChildrenReveal({
  parent,
  expanded
}: Readonly<{ parent: Parent; expanded: boolean }>) {
  const heightReveal = useHeightReveal()
  return (
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div {...heightReveal} className="overflow-y-clip">
          <div className="pt-2">
            <ExpandedChildren parent={parent.id} />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function ExpandedChildren({ parent }: Readonly<{ parent: TicketId }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = childTicketsRequest(orgSlug, slug, parent)
  const result = useAtomValue(childTickets(req))
  const status = Result.isInitial(result)
    ? m.tickets_sub_tickets_loading()
    : Result.isFailure(result)
      ? m.tickets_sub_tickets_load_failed()
      : null
  return (
    <BoardCardSubTickets>
      {status !== null ? (
        <BoardCardSubTicketsNote loading={Result.isInitial(result)}>
          {status}
        </BoardCardSubTicketsNote>
      ) : (
        <ChildLines rows={Result.getOrElse(result, () => [])} />
      )}
    </BoardCardSubTickets>
  )
}

function ChildLines({
  rows
}: Readonly<{
  rows: ReadonlyArray<TicketRow>
}>) {
  const [showAll, setShowAll] = useState(false)
  const settings = useOptionalBoardCardSettings()
  const shown = subTicketsShown(rows.length)
  const hidden = rows.length - shown
  const idWidth = `${Math.max(...rows.map((row) => row.ticket.id.length))}ch`
  return (
    <>
      {rows.slice(0, shown).map((row) => (
        <ChildLine key={row.key} ticket={row.ticket} idWidth={idWidth} />
      ))}
      {hidden > 0 && (
        <OverflowChildLines
          rows={rows.slice(shown)}
          idWidth={idWidth}
          showAll={showAll}
          hidden={hidden}
          locale={settings?.locale}
          onToggle={() => setShowAll((all) => !all)}
        />
      )}
    </>
  )
}

function OverflowChildLines({
  rows,
  idWidth,
  showAll,
  hidden,
  locale,
  onToggle
}: Readonly<{
  rows: ReadonlyArray<TicketRow>
  idWidth: string
  showAll: boolean
  hidden: number
  locale?: Locale
  onToggle: () => void
}>) {
  const heightReveal = useHeightReveal()
  return (
    <>
      <AnimatePresence initial={false}>
        {showAll && (
          <motion.li
            {...heightReveal}
            className="col-span-full grid grid-cols-subgrid overflow-y-clip"
          >
            <ul className="contents">
              {rows.map((row) => (
                <ChildLine
                  key={row.key}
                  ticket={row.ticket}
                  idWidth={idWidth}
                />
              ))}
            </ul>
          </motion.li>
        )}
      </AnimatePresence>
      <BoardCardSubTicketsMore onClick={onToggle}>
        {showAll
          ? m.tickets_sub_tickets_show_less({}, { locale })
          : showMoreLabel(hidden, locale)}
      </BoardCardSubTicketsMore>
    </>
  )
}

function ChildLine({
  ticket,
  idWidth
}: Readonly<{ ticket: Ticket; idWidth: string }>) {
  const { orgSlug, slug } = useProjectRoute()
  const settings = useOptionalBoardCardSettings()
  const inListRow = useContext(InListRow)
  const router = useRouter()
  const preload = () =>
    void router
      .preloadRoute({
        to: "/orgs/$orgSlug/projects/$slug/tickets/$id",
        params: { orgSlug, slug, id: ticket.id }
      })
      .catch(() => undefined)
  return (
    <BoardCardSubTicket
      status={
        settings === null ? (
          <TicketStatusIcon
            status={ticket.status}
            orgSlug={orgSlug}
            slug={slug}
          />
        ) : (
          <StatusIcon status={ticket.status} statuses={settings.statuses} />
        )
      }
      ticketKey={ticket.id}
      keyWidth={idWidth}
      title={ticket.title}
      render={
        inListRow ? (
          <a
            href={ticketHref(orgSlug, slug, ticket.id, undefined)}
            aria-label={`${ticket.id} ${ticket.title}`}
            onPointerEnter={preload}
            onFocus={preload}
          />
        ) : (
          <Link
            to="/orgs/$orgSlug/projects/$slug/tickets/$id"
            params={{ orgSlug, slug, id: ticket.id }}
            preload="intent"
          />
        )
      }
    />
  )
}
