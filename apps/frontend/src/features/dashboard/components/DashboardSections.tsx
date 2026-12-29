import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import type { Ticket } from "@pp/shared"
import {
  boardColumnClass,
  BoardColumnCount,
  boardColumnHeaderClass,
  BoardColumnTitle,
  boardColumnTone
} from "@pp/ui/board-column"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import { CircleDot, FolderKanban, Inbox, Rows3 } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { StatusGlyph } from "@pp/ui/status-glyph"
import { useRef } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import { currentUserId } from "@/features/auth/atoms/auth"
import { BoardCardControls } from "@/features/sprints/components/BoardCardControls"
import { VirtualSprintCards } from "@/features/sprints/components/VirtualSprintCards"
import { useBoardViewport } from "@/features/sprints/hooks/useBoardViewport"
import { getStatusIcon } from "@/features/statuses/lib/statusIcons"
import {
  myTicketBoard,
  myTickets,
  myTicketsRequest,
  type MyTicketsScope,
  myTicketUpdates,
  type CountedColumn,
  type MyTicketsRequest
} from "@/features/tickets/atoms/myTickets"
import { useClearSelectionWhen } from "@/features/tickets/components/ticket-list/TicketSelection"
import { useHeldView } from "@/hooks/useHeldView"
import { m } from "@/paraglide/messages"

import { DashboardCard, DashboardRows } from "./DashboardTicket"
import {
  DueSoonFirst,
  ProjectGroupedList,
  StatusGroupedList,
  type DashboardGrouping
} from "./GroupedTicketList"
import { MyTicketsPagination } from "./MyTicketsPagination"

export type MyTicketsView = "list" | "board"

type MyTicketsSectionProps = Readonly<{
  orgSlug: string
  view: MyTicketsView
  grouping: DashboardGrouping
  scope: MyTicketsScope
}>

export const GROUPING_OPTIONS = [
  { key: "project", label: m.tickets_grouping_project(), icon: FolderKanban },
  { key: "status", label: m.tickets_grouping_status(), icon: CircleDot },
  { key: "none", label: m.tickets_grouping_none(), icon: Rows3 }
] as const

const usePreferencesKey = (orgSlug: string) =>
  `${useAtomValue(currentUserId) ?? ""}:${orgSlug}`

export function MyTicketsSection({
  orgSlug,
  view,
  grouping,
  scope
}: MyTicketsSectionProps) {
  const preferencesKey = usePreferencesKey(orgSlug)
  useClearSelectionWhen(grouping)
  return (
    <section className="flex flex-1 flex-col gap-3">
      {view === "board" ? (
        <MyTicketsBoard orgSlug={orgSlug} scope={scope} />
      ) : (
        <MyTicketsList
          orgSlug={orgSlug}
          scope={scope}
          grouping={grouping}
          collapseKey={`projectproject:dashboard-sections-collapsed:${preferencesKey}:${grouping}`}
        />
      )}
    </section>
  )
}

function MyTicketsList({
  orgSlug,
  scope,
  grouping,
  collapseKey
}: Readonly<{
  orgSlug: string
  scope: MyTicketsScope
  grouping: DashboardGrouping
  collapseKey: string
}>) {
  const grouped = {
    orgSlug,
    scope,
    collapseKey,
    loading: <RowsSkeleton count={4} />,
    empty: <EmptyTickets q={scope.q} />
  }
  if (grouping === "none")
    return <FlatTicketList req={myTicketsRequest(orgSlug, scope)} />
  return (
    <DueSoonFirst {...grouped}>
      {(rest) =>
        grouping === "project" ? (
          <ProjectGroupedList {...rest} />
        ) : (
          <StatusGroupedList {...rest} />
        )
      }
    </DueSoonFirst>
  )
}

function FlatTicketList({ req: asked }: Readonly<{ req: MyTicketsRequest }>) {
  const { req, result } = useHeldView(asked, useAtomValue(myTickets(asked)))
  const refresh = useAtomRefresh(myTickets(asked))
  return (
    <AsyncView
      result={result}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} />
      )}
      onInitial={() => <RowsSkeleton count={4} />}
      onSuccess={({ value }) =>
        value.tickets.length === 0 ? (
          <EmptyTickets q={req.q} />
        ) : (
          <>
            <DashboardRows
              orgSlug={req.params.orgSlug}
              tickets={value.tickets}
              update={myTicketUpdates(req)}
            />
            <MyTicketsPagination
              req={req}
              nextCursor={value.nextCursor}
              loaded={value.tickets.length}
              total={value.total}
            />
          </>
        )
      }
    />
  )
}

function MyTicketsBoard({
  orgSlug,
  scope
}: Readonly<{ orgSlug: string; scope: MyTicketsScope }>) {
  const asked = myTicketsRequest(orgSlug, scope)
  const { req, result } = useHeldView(asked, useAtomValue(myTicketBoard(asked)))
  const refresh = useAtomRefresh(myTicketBoard(asked))
  return (
    <AsyncView
      result={result}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} />
      )}
      onInitial={() => <BoardSkeleton />}
      onSuccess={({ value }) =>
        value.columns.every((column) => column.items.length === 0) ? (
          <EmptyTickets q={req.q} />
        ) : (
          <>
            <TicketBoard
              req={req}
              columns={
                req.finished
                  ? value.columns
                  : value.columns.filter(
                      (column) => column.phase !== "finished"
                    )
              }
            />
            <MyTicketsPagination
              req={req}
              nextCursor={value.nextCursor}
              loaded={value.columns.reduce(
                (sum, column) => sum + column.items.length,
                0
              )}
              total={value.total}
            />
          </>
        )
      }
    />
  )
}

function TicketBoard({
  req,
  columns
}: Readonly<{
  req: MyTicketsRequest
  columns: ReadonlyArray<CountedColumn>
}>) {
  const ref = useRef<HTMLDivElement>(null)
  const { height, hasRightOverflow } = useBoardViewport(ref)
  return (
    <div className="relative -mx-4" style={{ height: height ?? 240 }}>
      <div
        ref={ref}
        className="h-full overflow-x-auto overscroll-x-contain px-4"
      >
        <div className="flex h-full gap-3">
          {columns.map((column) => (
            <TicketColumn key={column.key} req={req} column={column} />
          ))}
        </div>
      </div>
      {hasRightOverflow && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 z-20 w-4 bg-linear-to-l from-page to-transparent"
        />
      )}
    </div>
  )
}

function TicketColumn({
  req,
  column
}: Readonly<{ req: MyTicketsRequest; column: CountedColumn }>) {
  const items = new Map(column.items.map((item) => [item.ticket, item]))
  const keyOf = (ticket: Ticket) =>
    `${items.get(ticket)?.project.slug ?? ""}/${ticket.id}`
  return (
    <section
      data-slot="board-column"
      className={boardColumnClass}
      style={boardColumnTone(null)}
    >
      <div className={boardColumnHeaderClass}>
        <BoardColumnTitle
          icon={
            <StatusGlyph
              icon={getStatusIcon(column.icon)}
              color={column.color}
            />
          }
          label={column.label}
        />
        <BoardColumnCount value={column.count} />
      </div>
      <BoardCardControls>
        <VirtualSprintCards
          tickets={column.items.map((item) => item.ticket)}
          isDraggable={false}
          status={column.key}
          filterKey={column.key}
          keyOf={keyOf}
        >
          {(ticket) => {
            const item = items.get(ticket)
            return item === undefined ? null : (
              <DashboardCard
                orgSlug={req.params.orgSlug}
                item={item}
                update={myTicketUpdates(req)}
              />
            )
          }}
        </VirtualSprintCards>
      </BoardCardControls>
    </section>
  )
}

function EmptyTickets({ q }: Readonly<{ q?: string }>) {
  const searched = q !== undefined && q !== ""
  return (
    <Empty variant="bleed" intensity="subtle" animated={false}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox strokeWidth={1.75} />
        </EmptyMedia>
        <EmptyTitle>
          {searched
            ? m.org_dashboard_my_tickets_no_match_title({ q })
            : m.org_dashboard_my_tickets_empty_title()}
        </EmptyTitle>
        <EmptyDescription>
          {searched
            ? m.org_dashboard_my_tickets_no_match_body()
            : m.org_dashboard_my_tickets_empty_body()}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function RowsSkeleton({ count }: Readonly<{ count: number }>) {
  return (
    <div className="flex flex-col gap-1">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-10 skeleton rounded-md bg-muted/60" />
      ))}
    </div>
  )
}

function BoardSkeleton() {
  return (
    <div className="flex gap-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className={cn(boardColumnClass, "h-48 skeleton")} />
      ))}
    </div>
  )
}
