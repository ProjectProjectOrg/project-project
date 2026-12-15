import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type {
  Member,
  ProjectStatus,
  Ticket,
  TicketId,
  TicketStatus
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { memo, useEffect } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import type { BoardTicketCreate } from "@/features/sprints/components/BoardTicketDraft"
import { SprintBoardColumn } from "@/features/sprints/components/SprintBoardColumn"
import {
  columnCreateFor,
  type BoardDraft,
  type BoardDraftActions
} from "@/features/sprints/hooks/useBoardDraft"
import {
  columnReorder,
  type StatusReorder
} from "@/features/sprints/hooks/useStatusReorder"
import {
  createdRowInPlace,
  onlySprint,
  placesInManualOrder
} from "@/features/sprints/lib/inlineCreate"
import {
  backlogTicketUpdates,
  loadMoreBacklog,
  type BacklogRequest
} from "@/features/tickets/atoms/backlog"
import { m } from "@/paraglide/messages"

export const BacklogColumn = memo(function BacklogColumn({
  columnIndex,
  req,
  status,
  statuses,
  order,
  tickets,
  keyOf,
  count,
  loadedCount,
  nextCursor,
  filterKey,
  members,
  canDrag,
  canCreate,
  manual,
  inertTicketIds,
  reorderMode,
  reorder,
  collapsed,
  toggleCollapsed,
  columnDraft,
  draftActions,
  createTicket
}: Readonly<{
  columnIndex: number
  req: BacklogRequest
  status: TicketStatus
  statuses: ReadonlyArray<ProjectStatus>
  order: ReadonlyArray<TicketStatus>
  tickets: ReadonlyArray<Ticket>
  keyOf: (ticket: Ticket) => string
  count: number
  loadedCount: number
  nextCursor: string | null
  filterKey: string
  members: ReadonlyArray<Member>
  canDrag: boolean
  canCreate: boolean
  manual: boolean
  inertTicketIds: ReadonlySet<TicketId>
  reorderMode: boolean
  reorder: StatusReorder | null
  collapsed: boolean
  toggleCollapsed: (status: string) => void
  columnDraft: BoardDraft | null
  draftActions: BoardDraftActions
  createTicket: BoardTicketCreate
}>) {
  const create = canCreate
    ? columnCreateFor(status, columnDraft, draftActions, {
        submit: createTicket,
        insertable: placesInManualOrder(req.query),
        sprint: onlySprint(req.query),
        showsInPlace: (input) =>
          createdRowInPlace(
            req.query,
            input,
            DateTime.toDate(DateTime.nowUnsafe())
          )
      })
    : undefined

  return (
    <SprintBoardColumn
      columnIndex={columnIndex}
      update={backlogTicketUpdates(req)}
      status={status}
      statuses={statuses}
      tickets={tickets}
      filterKey={filterKey}
      count={count}
      members={members}
      isDraggable={canDrag}
      ordered={manual}
      inertTicketIds={inertTicketIds}
      lastFlash={null}
      reorderMode={reorderMode}
      reorder={columnReorder(reorder, order, status)}
      collapsed={collapsed}
      onToggleCollapsed={() => toggleCollapsed(status)}
      create={create}
      keyOf={keyOf}
      footer={(nearEnd) =>
        nextCursor !== null ? (
          <ColumnLoadMore
            req={req}
            status={status}
            nearEnd={nearEnd}
            remaining={Math.max(0, count - loadedCount)}
          />
        ) : null
      }
    />
  )
})

const ColumnLoadMore = memo(function ColumnLoadMore({
  req,
  status,
  nearEnd,
  remaining
}: Readonly<{
  req: BacklogRequest
  status: TicketStatus
  nearEnd: boolean
  remaining: number
}>) {
  const loadMore = useAtomSet(loadMoreBacklog({ req, status }))
  const loadMoreState = useAtomValue(loadMoreBacklog({ req, status }))
  const failed = Result.isFailure(loadMoreState)
  const idle = !loadMoreState.waiting && !failed

  useEffect(() => {
    if (nearEnd && idle) loadMore()
  }, [nearEnd, idle, loadMore])

  return (
    <>
      <AsyncView
        result={loadMoreState}
        contained
        reset={() => loadMore()}
        onInitial={() => null}
        onSuccess={() => null}
      />
      {failed && (
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          onClick={() => loadMore()}
        >
          {m.tickets_section_load_more_button({ remaining })}
        </Button>
      )}
    </>
  )
})
