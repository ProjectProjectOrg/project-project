import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { GroupPolicy, TicketPolicy } from "@pp/access/policies"
import {
  SPRINT_SECTION_UNSCHEDULED,
  TICKET_LIST_LIMIT,
  type Member,
  type ProjectStatus,
  type TicketListQuery,
  type TicketStatus,
  type TicketParent
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Loader2 } from "@pp/ui/icons"
import { ItemList } from "@pp/ui/item-list"
import { cn } from "@pp/ui/lib/utils"
import { ListSectionBody } from "@pp/ui/list-section"
import * as Result from "effect/reactivity/AsyncResult"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  backlogRequest,
  encodeTicketListQuery,
  loadMoreBacklog,
  type BacklogRequest
} from "@/features/tickets/atoms/backlog"
import { justCreatedTicket } from "@/features/tickets/atoms/createTicket"
import type { EpicSectionsRequest } from "@/features/tickets/atoms/epicSections"
import type { SprintSectionsRequest } from "@/features/tickets/atoms/sprintSections"
import type {
  BulkTicketMoveAtom,
  BulkTicketUpdateAtom,
  TicketUpdates
} from "@/features/tickets/atoms/ticketRows"
import { isFresh } from "@/features/tickets/lib/createdRow"
import type { ListDropTarget } from "@/features/tickets/lib/listDrop"
import type { TicketRowPage } from "@/features/tickets/lib/ticketRows"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

import { LandingFlash } from "./CreatedRow"
import { useSectionDrop } from "./ListRowDrag"
import { SectionHeader, type SectionHeading } from "./SectionHeader"
import { SectionRows } from "./SectionRows"
import { SectionTicketCreator } from "./SectionTicketCreator"

export function SectionList({
  status,
  statuses,
  query,
  count,
  page,
  collapsed,
  onToggleCollapsed,
  members,
  heading,
  canCreate = true,
  pagination,
  update,
  bulkUpdate,
  emptyMessage,
  snapshotReq,
  parent,
  dropTarget,
  bulkMove
}: Readonly<{
  heading?: SectionHeading
  canCreate?: boolean
  pagination?: ReactNode
  update: TicketUpdates
  bulkUpdate: BulkTicketUpdateAtom
  snapshotReq?: SprintSectionsRequest | EpicSectionsRequest
  parent?: TicketParent
  dropTarget?: ListDropTarget
  bulkMove?: BulkTicketMoveAtom
  emptyMessage?: string
  status: TicketStatus
  statuses: ReadonlyArray<ProjectStatus>
  query: TicketListQuery
  count: number
  page: TicketRowPage
  collapsed: boolean
  onToggleCollapsed: () => void
  members: ReadonlyArray<Member>
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const actor = useProjectActor()
  const editable = TicketPolicy.canChange(actor, { content: true })
  const canCreateTickets = canCreate && actor.call("tickets", "quickCreate")
  const req = backlogRequest(orgSlug, slug, query)
  const [creating, setCreating] = useState(false)
  const [openedEmpty, setOpenedEmpty] = useState(false)
  const empty = count === 0 && emptyMessage === undefined
  const shut = empty ? !openedEmpty : collapsed

  const { items } = page
  const inOneSprint =
    snapshotReq?._view !== "sprintSections" &&
    query.groupId?.length === 1 &&
    query.groupId[0] !== "ungrouped"

  const shellRef = useRef<HTMLDivElement>(null)
  const sectionRef = useRef<HTMLDivElement>(null)
  const { drop, over, landed, settle } = useSectionDrop(sectionRef, {
    target: dropTarget,
    tickets: items.map((row) => row.ticket),
    update,
    bulkMove,
    ordered:
      query.sort.key === "manual" && query.sort.dir === "asc" && editable,
    canRegroup: canRegroup(actor, dropTarget, editable),
    canLeaveSprint: GroupPolicy.can(actor, "sprint", "remove_ticket")
  })

  const created = useAtomValue(justCreatedTicket)
  const holdsCreated =
    created !== null && items.some(({ ticket }) => ticket.id === created.id)
  const opened = useRef<typeof created>(null)
  useEffect(() => {
    if (!collapsed || !holdsCreated || created === opened.current) return
    opened.current = created
    if (created !== null && isFresh(created.at)) onToggleCollapsed()
  }, [collapsed, holdsCreated, created, onToggleCollapsed])

  const onStartCreate = () => {
    if (collapsed && !empty) onToggleCollapsed()
    setCreating(true)
  }
  const onDismissCreate = () => setCreating(false)
  const more = pagination ?? (
    <SectionPagination
      req={req}
      collapsed={collapsed}
      status={status}
      page={page}
      count={count}
    />
  )

  return (
    <div
      ref={sectionRef}
      className={cn(
        "relative isolate flex flex-col rounded-lg transition-[background-color] duration-200 ease-out",
        over && "bg-accent/40"
      )}
      data-creating={creating || undefined}
    >
      {shut && landed !== null && (
        <LandingFlash at={landed.at} className="rounded-lg" onDone={settle} />
      )}
      <SectionHeader
        ref={shellRef}
        heading={heading}
        canCreate={canCreateTickets}
        status={status}
        statuses={statuses}
        count={count}
        collapsed={shut}
        creating={creating}
        onToggleCollapsed={
          empty ? () => setOpenedEmpty((open) => !open) : onToggleCollapsed
        }
        onStartCreate={onStartCreate}
        onDismissCreate={onDismissCreate}
        creator={
          <SectionTicketCreator
            status={status}
            parent={parent}
            query={query}
            snapshotReq={snapshotReq}
            containerRef={shellRef}
            onDone={onDismissCreate}
          />
        }
      />

      <ListSectionBody collapsed={shut}>
        {items.length === 0 ? (
          <>
            <div className="px-3 py-4 text-center text-caption text-muted-foreground">
              {emptyMessage ?? "—"}
            </div>
            {more}
          </>
        ) : (
          <SectionRows
            items={items}
            drop={drop}
            update={update}
            bulkUpdate={bulkUpdate}
            members={members}
            editable={editable}
            contextParent={
              query.parent?.length === 1 ? query.parent[0] : undefined
            }
            showSprint={!inOneSprint}
            total={page.nextCursor === null ? 0 : count}
            footer={more}
          />
        )}
      </ListSectionBody>
    </div>
  )
}

function canRegroup(
  actor: ReturnType<typeof useProjectActor>,
  target: ListDropTarget | undefined,
  editable: boolean
) {
  if (target === undefined) return false
  if (target.grouping === "status") {
    return TicketPolicy.canChange(actor, { status: true })
  }
  if (target.grouping === "sprint") {
    return GroupPolicy.can(
      actor,
      "sprint",
      target.key === SPRINT_SECTION_UNSCHEDULED ? "remove_ticket" : "add_ticket"
    )
  }
  return editable
}

function SectionPagination({
  req,
  status,
  page,
  count,
  collapsed
}: {
  req: BacklogRequest
  status: TicketStatus
  page: TicketRowPage
  count: number
  collapsed: boolean
}) {
  const loadMore = useAtomSet(loadMoreBacklog({ req, status }))
  const loadMoreState = useAtomValue(loadMoreBacklog({ req, status }))
  const loadingMore = loadMoreState.waiting

  const { items, nextCursor } = page
  const remaining = Math.max(0, count - items.length)
  return (
    <>
      <AsyncView
        result={loadMoreState}
        contained
        reset={() => loadMore()}
        onInitial={() => null}
        onSuccess={() => null}
      />
      <TicketPagination
        requestKey={`${req.params.orgSlug}/${req.params.slug}:${encodeTicketListQuery(req.query)}`}
        nextCursor={nextCursor}
        remaining={remaining}
        collapsed={collapsed}
        loadingMore={loadingMore}
        failed={Result.isFailure(loadMoreState)}
        loadMore={() => loadMore()}
      />
    </>
  )
}

type TicketPaginationProps = Readonly<{
  requestKey: string
  nextCursor: string | null
  remaining: number
  collapsed: boolean
  loadingMore: boolean
  failed: boolean
  loadMore: () => void
}>

export function TicketPagination({
  requestKey,
  nextCursor,
  remaining,
  collapsed,
  loadingMore,
  failed,
  loadMore
}: TicketPaginationProps) {
  return (
    <>
      {nextCursor !== null && (
        <ItemList.AutoLoad
          aheadRows={TICKET_LIST_LIMIT}
          key={`${requestKey}:${nextCursor}`}
          cursor={nextCursor}
          enabled={!collapsed && !loadingMore && !failed}
          loadMore={loadMore}
        >
          {failed ? (
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              onClick={loadMore}
            >
              {m.tickets_section_load_more_button({ remaining })}
            </Button>
          ) : (
            <div
              role="status"
              className={cn(
                "flex h-7 items-center gap-2 text-caption text-muted-foreground",
                !loadingMore && "invisible"
              )}
            >
              <Loader2
                className={cn(
                  "size-4",
                  loadingMore && "animate-spin motion-reduce:animate-none"
                )}
                strokeWidth={1.75}
              />
              {m.tickets_load_more_loading()}
            </div>
          )}
        </ItemList.AutoLoad>
      )}
    </>
  )
}
