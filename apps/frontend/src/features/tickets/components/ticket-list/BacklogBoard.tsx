import {
  RegistryContext,
  useAtomRefresh,
  useAtomSet,
  useAtomValue
} from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import type {
  Member,
  ProjectStatus,
  Ticket,
  TicketId,
  TicketListQuery,
  TicketStatus
} from "@pp/shared"
import {
  BoardColumns,
  useBoardAutoScroll,
  useBoardCardDrop
} from "@pp/ui/board-drag"
import { DitherShell } from "@pp/ui/dither-shell"
import { HotkeysProvider } from "@tanstack/react-hotkeys"
import { m as motion } from "motion/react"
import { useContext, useMemo, useRef } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { BoardCardSettings } from "@/features/sprints/components/BoardCardSettings"
import { HiddenColumnsEmpty } from "@/features/sprints/components/HiddenColumnsEmpty"
import { useBoardColumns } from "@/features/sprints/hooks/useBoardColumns"
import { useBoardDraft } from "@/features/sprints/hooks/useBoardDraft"
import {
  BoardKeyboardContext,
  useBoardKeyboardNavigation
} from "@/features/sprints/hooks/useBoardKeyboardNavigation"
import { useBoardViewport } from "@/features/sprints/hooks/useBoardViewport"
import type { StatusReorder } from "@/features/sprints/hooks/useStatusReorder"
import { visibleColumns } from "@/features/sprints/lib/boardColumns"
import {
  boardEdit,
  boardMove,
  boardStatusesFor,
  DropData,
  isDragData,
  isDropData
} from "@/features/sprints/lib/boardUtils"
import {
  backlogRequest,
  updateBacklogTicket,
  type BacklogRequest,
  quickCreateBacklogTicket,
  encodeTicketListQuery,
  type BacklogValue
} from "@/features/tickets/atoms/backlog"
import type { TicketRow } from "@/features/tickets/lib/ticketRows"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

import { BacklogColumn } from "./BacklogColumn"
import { useExpandSubTicketsCommand } from "./useExpandSubTicketsCommand"

type BacklogBoardProps = Readonly<{
  query: TicketListQuery
  members: ReadonlyArray<Member>
  snapshot: BacklogValue
  // Reordering the columns by their grips; null for people who can't.
  reorder: StatusReorder | null
}>

export function BacklogBoard(props: BacklogBoardProps) {
  const { orgSlug, slug } = useProjectRoute()
  const statusReq = statusesRequest(orgSlug, slug)
  const statuses = useAtomValue(statusesFor(statusReq))
  const refreshStatuses = useAtomRefresh(statusesFor(statusReq))

  return (
    <AsyncView
      result={statuses}
      contained
      reset={refreshStatuses}
      onInitial={() => (
        <DitherShell contained animated>
          {null}
        </DitherShell>
      )}
      onSuccess={({ value }) => (
        <BacklogBoardContent {...props} statuses={value} />
      )}
    />
  )
}

function BacklogBoardContent({
  query,
  members,
  snapshot,
  statuses,
  reorder
}: BacklogBoardProps & { statuses: ReadonlyArray<ProjectStatus> }) {
  useExpandSubTicketsCommand()
  const { orgSlug, slug } = useProjectRoute()
  const req = useMemo(
    () => backlogRequest(orgSlug, slug, query),
    [orgSlug, slug, query]
  )
  const ref = useRef<HTMLDivElement>(null)
  const { canMove, canDrag, canCreate, manual } = useBoardPermissions(query)
  const draft = useBoardDraft()
  const createTicket = useAtomSet(quickCreateBacklogTicket(req), {
    mode: "promiseExit"
  })
  const filterKey = encodeTicketListQuery(query)
  const reorderMode = reorder?.reorderMode ?? false
  const dragOrder = reorder?.dragOrder ?? null
  const { height, hasRightOverflow } = useBoardViewport(ref)
  useBoardAutoScroll(ref, !reorderMode && canDrag)

  const layout = useBoardColumns("backlog")
  const collapsed = new Set(layout.collapsed)
  const statusSlugs = useMemo(
    () => visibleColumns(boardStatusesFor(statuses), layout.hidden),
    [statuses, layout.hidden]
  )

  const order = useMemo(
    () =>
      dragOrder === null
        ? statusSlugs
        : dragOrder.flatMap((slug) =>
            statusSlugs.filter((status) => status === slug)
          ),
    [dragOrder, statusSlugs]
  )

  const columns = useMemo(
    () => buildColumns(snapshot, order),
    [snapshot, order]
  )

  const inertTicketIds = useMemo(() => {
    let pending: Set<TicketId> | null = null
    for (const column of columns) {
      for (const row of column.rows) {
        if (row.pending) {
          if (pending === null) pending = new Set()
          pending.add(row.ticket.id)
        }
      }
    }
    return pending ?? EMPTY_TICKET_IDS
  }, [columns])

  useBacklogCardDrop(req, columns, !reorderMode && canDrag, canMove, manual)

  const keyboard = useBoardKeyboardNavigation(
    ref,
    !reorderMode && order.length > 0
  )

  return (
    <HotkeysProvider scope="board">
      <BoardKeyboardContext value={keyboard.context}>
        <div className="relative" style={{ height: height ?? 240 }}>
          <motion.div
            ref={ref}
            role={keyboard.context ? "grid" : undefined}
            aria-label={m.tickets_board_aria_label()}
            aria-colcount={keyboard.context ? order.length : undefined}
            aria-rowcount={keyboard.context ? 1 : undefined}
            onKeyDown={keyboard.onKeyDown}
            layoutScroll={reorderMode}
            className="h-full overflow-x-auto overscroll-x-contain"
          >
            {order.length === 0 && layout.hidden.length > 0 ? (
              <HiddenColumnsEmpty onShowAll={layout.showAll} />
            ) : (
              <BoardCardSettings>
                <BoardColumns
                  role={keyboard.context ? "row" : undefined}
                  values={order}
                  reordering={reorderMode}
                  onReorder={(next) => reorder?.setDragOrder(next)}
                  className="flex h-full gap-3"
                >
                  {columns.map((column, columnIndex) => (
                    <BacklogColumn
                      key={column.status}
                      columnIndex={columnIndex}
                      req={req}
                      status={column.status}
                      statuses={statuses}
                      order={order}
                      tickets={column.tickets}
                      keyOf={column.keyOf}
                      count={column.count}
                      loadedCount={column.rows.length}
                      nextCursor={column.nextCursor}
                      filterKey={filterKey}
                      members={members}
                      canDrag={canDrag}
                      canCreate={
                        canCreate && (column.status === "todo" || canMove)
                      }
                      manual={manual}
                      inertTicketIds={inertTicketIds}
                      reorderMode={reorderMode}
                      reorder={reorder}
                      collapsed={collapsed.has(column.status)}
                      toggleCollapsed={layout.toggleCollapsed}
                      columnDraft={
                        draft.draft?.status === column.status
                          ? draft.draft
                          : null
                      }
                      draftActions={draft.actions}
                      createTicket={createTicket}
                    />
                  ))}
                </BoardColumns>
              </BoardCardSettings>
            )}
          </motion.div>
          {hasRightOverflow && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-0 z-20 w-4 bg-linear-to-l from-page to-transparent"
            />
          )}
        </div>
      </BoardKeyboardContext>
    </HotkeysProvider>
  )
}

const EMPTY_TICKET_IDS: ReadonlySet<TicketId> = new Set()

type BoardColumn = Readonly<{
  status: string
  rows: ReadonlyArray<TicketRow>
  tickets: ReadonlyArray<Ticket>
  keyOf: (ticket: Ticket) => string
  count: number
  nextCursor: string | null
}>

const EMPTY_ROWS: ReadonlyArray<TicketRow> = []
const EMPTY_TICKETS: ReadonlyArray<Ticket> = []
const defaultKeyOf = (ticket: Ticket) => ticket.id

const columnCache = new WeakMap<
  ReadonlyArray<TicketRow>,
  Readonly<{
    tickets: ReadonlyArray<Ticket>
    keyOf: (ticket: Ticket) => string
  }>
>()

function cachedColumnData(rows: ReadonlyArray<TicketRow>) {
  if (rows.length === 0) return { tickets: EMPTY_TICKETS, keyOf: defaultKeyOf }
  const cached = columnCache.get(rows)
  if (cached !== undefined) return cached
  const keys = new Map(rows.map((row) => [row.ticket.id, row.key]))
  const value = {
    tickets: rows.map((row) => row.ticket),
    keyOf: (ticket: Ticket) => keys.get(ticket.id) ?? ticket.id
  }
  columnCache.set(rows, value)
  return value
}

function buildColumns(
  snapshot: BacklogValue,
  statusSlugs: ReadonlyArray<TicketStatus>
) {
  return statusSlugs.map((status) => {
    const page = snapshot.sections[status]
    const rows = page?.items ?? EMPTY_ROWS
    const { tickets, keyOf } = cachedColumnData(rows)
    return {
      status,
      rows,
      tickets,
      keyOf,
      count: snapshot.counts.byStatus[status] ?? 0,
      nextCursor: page?.nextCursor ?? null
    } satisfies BoardColumn
  })
}

function useBoardPermissions(query: BacklogBoardProps["query"]) {
  const actor = useProjectActor()
  const canMove = TicketPolicy.canChange(actor, { status: true })
  const manual =
    query.sort.key === "manual" &&
    TicketPolicy.canChange(actor, { content: true })
  const canDrag = canMove || manual
  return {
    canMove,
    manual,
    canDrag,
    canCreate: actor.call("tickets", "quickCreate")
  }
}

function useBacklogCardDrop(
  req: BacklogRequest,
  columns: ReadonlyArray<BoardColumn>,
  enabled: boolean,
  canMove: boolean,
  manual: boolean
) {
  const registry = useContext(RegistryContext)

  useBoardCardDrop(enabled, (src, dst) => {
    if (!isDragData(src) || !isDropData(dst)) return
    if (DropData.guards.card(dst) && dst.id === src.id) return
    const row = columns
      .find((column) => column.status === src.status)
      ?.rows.find((r) => r.ticket.id === src.id)
    if (!row || row.pending) return
    const status = dst.status !== src.status ? dst.status : undefined
    if (status !== undefined && !canMove) return
    const column = columns.find((c) => c.status === dst.status)?.tickets ?? []
    const position = manual ? boardMove(column, column, src.id, dst) : undefined
    const edit = boardEdit(status, position)
    if (edit === null) return
    registry.set(updateBacklogTicket({ req, id: src.id }), edit)
  })
}
