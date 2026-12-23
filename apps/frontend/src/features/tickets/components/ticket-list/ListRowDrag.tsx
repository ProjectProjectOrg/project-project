import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element"
import {
  draggable,
  dropTargetForElements,
  monitorForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { disableNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/disable-native-drag-preview"
import type { ElementDragType } from "@atlaskit/pragmatic-drag-and-drop/types"
import { RegistryContext, useAtomValue } from "@effect/atom-react"
import {
  BULK_TICKETS_MAX,
  SPRINT_SECTION_UNSCHEDULED,
  TicketId,
  type Ticket
} from "@pp/shared"
import { cn } from "@pp/ui/lib/utils"
import * as Atom from "effect/reactivity/Atom"
import * as Schema from "effect/Schema"
import {
  createContext,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject
} from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type {
  BulkTicketMoveAtom,
  TicketUpdates
} from "@/features/tickets/atoms/ticketRows"
import {
  listBulkDrop,
  listDropEdit,
  movingGap,
  sectionEdit,
  type DraggedRow,
  type ListDropTarget,
  type RowGap
} from "@/features/tickets/lib/listDrop"
import { RowDragData, isRowDragData } from "@/features/tickets/lib/rowDragData"
import { selectionKey } from "@/features/tickets/lib/ticketSelection"

import { LandingFlash, RowEnter } from "./CreatedRow"
import { fireSelected } from "./selectionStore"
import { useSelectionActions, useSelectionStore } from "./TicketSelection"

const SectionDropData = Schema.TaggedStruct("list-section", {})

const RowDropData = Schema.TaggedStruct("list-row-target", {
  gap: Schema.Union([TicketId, Schema.Literal("end")])
})
const isRowDropData = Schema.is(RowDropData)

type DragPayload = ElementDragType["payload"]["data"]

const draggedRows = (data: DragPayload) =>
  isRowDragData(data)
    ? data.rows.map(({ ticketType, ...row }) => ({ ...row, type: ticketType }))
    : null

const notDragging: ReadonlySet<TicketId> = new Set()

let activeRowDrag = false
const rowDragListeners = new Set<() => void>()
let stopRowDragMonitor: (() => void) | null = null

const setActiveRowDrag = (next: boolean) => {
  if (activeRowDrag === next) return
  activeRowDrag = next
  for (const listener of rowDragListeners) listener()
}

const subscribeRowDrag = (listener: () => void) => {
  if (rowDragListeners.size === 0) {
    stopRowDragMonitor = monitorForElements({
      canMonitor: ({ source }) => isRowDragData(source.data),
      onGenerateDragPreview: () => setActiveRowDrag(true),
      onDragStart: () => setActiveRowDrag(true),
      onDrop: () => setActiveRowDrag(false)
    })
  }
  rowDragListeners.add(listener)
  return () => {
    rowDragListeners.delete(listener)
    if (rowDragListeners.size === 0) {
      stopRowDragMonitor?.()
      stopRowDragMonitor = null
      activeRowDrag = false
    }
  }
}

const getRowDragSnapshot = () => activeRowDrag
const getServerRowDragSnapshot = () => false

const RowDragActiveContext = createContext(false)

const draggingRows = Atom.make((get) => {
  get.addFinalizer(
    monitorForElements({
      canMonitor: ({ source }) => isRowDragData(source.data),
      onDragStart: ({ source }) =>
        get.setSelf(new Set(draggedRows(source.data)?.map(({ id }) => id))),
      onDrop: () => get.setSelf(notDragging)
    })
  )
  return notDragging
})

const noGap = Atom.make<RowGap | null>(null)

type Landing = Readonly<{ ids: ReadonlyArray<TicketId>; at: number }>

export type SectionDrop = Readonly<{
  section: string
  ordered: boolean
  gap: Atom.Atom<RowGap | null>
  landed: Landing | null
  settle: () => void
  accepts: (data: DragPayload) => boolean
}>

const SectionDropContext = createContext<SectionDrop | null>(null)

type SectionDropOptions = Readonly<{
  target: ListDropTarget | undefined
  tickets: ReadonlyArray<Ticket>
  update: TicketUpdates
  bulkMove: BulkTicketMoveAtom | undefined
  ordered: boolean
  canRegroup: boolean
  canLeaveSprint: boolean
}>

const acceptsRows = (data: DragPayload, options: SectionDropOptions) => {
  const rows = draggedRows(data)
  const { target } = options
  if (rows === null || target === undefined) return false
  if (rows.length > 1 && options.bulkMove === undefined) return false
  if (rows.length > BULK_TICKETS_MAX) return false
  if (rows.every((row) => row.section === target.key)) return options.ordered
  const leavesSprint = (row: DraggedRow) =>
    target.grouping === "sprint" &&
    row.section !== SPRINT_SECTION_UNSCHEDULED &&
    row.section !== target.key
  return (
    options.canRegroup &&
    rows.every(
      (row) =>
        (!leavesSprint(row) || options.canLeaveSprint) &&
        sectionEdit(row, target) !== null
    )
  )
}

export function useSectionDrop(
  ref: RefObject<HTMLElement | null>,
  options: SectionDropOptions
) {
  const registry = useContext(RegistryContext)
  const selection = useSelectionStore()
  const [over, setOver] = useState(false)
  const [gap] = useState(() => Atom.make<RowGap | null>(null))
  const [landed, setLanded] = useState<Landing | null>(null)
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const { ordered, canRegroup, target } = options
  const key = target?.key
  const completed = target?.grouping === "sprint" && target.completed
  const active = key !== undefined && !completed && (ordered || canRegroup)

  useEffect(() => {
    const element = ref.current
    if (!element || !active) return undefined
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => acceptsRows(source.data, latest.current),
      getData: () => SectionDropData.make({}),
      onDragEnter: ({ source }) =>
        setOver(
          draggedRows(source.data)?.some((row) => row.section !== key) ?? false
        ),
      onDrag: ({ source, location }) => {
        const rows = draggedRows(source.data)
        const inner = location.current.dropTargets[0]?.data
        registry.set(
          gap,
          rows === null || !isRowDropData(inner)
            ? null
            : rows.length === 1
              ? movingGap(latest.current.tickets, rows[0].id, inner.gap)
              : inner.gap
        )
      },
      onDragLeave: () => {
        setOver(false)
        registry.set(gap, null)
      },
      onDrop: ({ source, location }) => {
        setOver(false)
        registry.set(gap, null)
        const rows = draggedRows(source.data)
        const current = latest.current
        if (rows === null || current.target === undefined) return
        const inner = location.current.dropTargets[0]?.data
        const gapAt = isRowDropData(inner) ? inner.gap : null
        const at = performance.now()
        if (rows.length === 1) {
          const [row] = rows
          const edit = listDropEdit(
            row,
            current.target,
            current.tickets,
            gapAt,
            current.ordered
          )
          if (edit === null) return
          registry.set(current.update.patch(row.id), edit)
          setLanded({ ids: [row.id], at })
          return
        }
        if (current.bulkMove === undefined) return
        const move = listBulkDrop(
          rows,
          current.target,
          current.tickets,
          gapAt,
          current.ordered
        )
        if (move === null) return
        if (selection === null) registry.set(current.bulkMove, move)
        else {
          fireSelected(
            registry,
            selection,
            current.bulkMove,
            move,
            move.tickets.length
          )
        }
        setLanded({ ids: move.tickets, at })
      }
    })
  }, [ref, active, key, registry, selection, gap])

  const settle = () => setLanded(null)
  const drop: SectionDrop | null = active
    ? {
        section: key,
        ordered,
        gap,
        landed,
        settle,
        accepts: (data) => acceptsRows(data, latest.current)
      }
    : null
  return { drop, over, landed, settle }
}

export function SectionDropProvider({
  drop,
  children
}: Readonly<{ drop: SectionDrop | null; children: ReactNode }>) {
  const rowDragActive = useSyncExternalStore(
    subscribeRowDrag,
    getRowDragSnapshot,
    getServerRowDragSnapshot
  )
  return (
    <RowDragActiveContext value={rowDragActive}>
      <SectionDropContext value={drop}>{children}</SectionDropContext>
    </RowDragActiveContext>
  )
}

function ActiveRowDropIndicators({
  id,
  nextId,
  drop,
  onDraggingChange
}: Readonly<{
  id: TicketId
  nextId: TicketId | null
  drop: SectionDrop | null
  onDraggingChange: (dragging: boolean) => void
}>) {
  const dragging = useAtomValue(draggingRows, (ids) => ids.has(id))
  const edge = useAtomValue(drop?.gap ?? noGap, (gap) =>
    gap === id ? "top" : gap === "end" && nextId === null ? "bottom" : null
  )
  useLayoutEffect(() => {
    onDraggingChange(dragging)
    return () => onDraggingChange(false)
  }, [dragging, onDraggingChange])
  if (edge === null) return null
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-foreground/60",
        edge === "top" ? "-top-0.75" : "-bottom-0.75"
      )}
    />
  )
}

export function DraggableRow({
  ticket,
  nextId,
  pending,
  enter,
  flash,
  className,
  children
}: Readonly<{
  ticket: Ticket
  nextId: TicketId | null
  pending: boolean
  enter: boolean
  flash: ReactNode
  className: string
  children: ReactNode
}>) {
  const drop = use(SectionDropContext)
  const rowDragActive = use(RowDragActiveContext)
  const { slug } = useProjectRoute()
  const selection = useSelectionActions(selectionKey(slug, ticket.id))
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const latest = useRef({
    drop,
    selected: selection.selectedTickets,
    ticket,
    nextId
  })
  useLayoutEffect(() => {
    latest.current = {
      drop,
      selected: selection.selectedTickets,
      ticket,
      nextId
    }
  })
  const section = drop?.section
  const ordered = drop?.ordered ?? false
  const { id } = ticket

  useEffect(() => {
    const element = ref.current
    if (!element || section === undefined || pending) return undefined
    let stopDrag: (() => void) | null = null
    // On touch a long press selects the row, and drags it once it's selected.
    let selects = false
    const onPointerDown = (event: PointerEvent) => {
      selects =
        event.pointerType === "touch" &&
        element.querySelector("[data-selected]") === null
    }
    const arm = () => {
      if (stopDrag !== null) return
      element.removeEventListener("pointerenter", arm)
      element.removeEventListener("pointerdown", arm)
      stopDrag = draggable({
        element,
        canDrag: () => !selects,
        getInitialData: () => {
          const { ticket: current, selected } = latest.current
          return RowDragData.make({
            title: current.title,
            priority: current.priority,
            rows: [
              {
                id: current.id,
                ticketType: current.type,
                subTicketCount: current.subTicketCount ?? 0,
                rank: current.rank,
                section
              },
              ...selected.flatMap((other) =>
                other.id === current.id
                  ? []
                  : [
                      {
                        id: other.id,
                        ticketType: other.type,
                        subTicketCount: other.subTicketCount ?? 0,
                        rank: other.rank,
                        section: ""
                      }
                    ]
              )
            ]
          })
        },
        onGenerateDragPreview: ({ nativeSetDragImage }) =>
          disableNativeDragPreview({ nativeSetDragImage })
      })
    }
    element.addEventListener("pointerenter", arm, { once: true })
    element.addEventListener("pointerdown", arm, { once: true })
    element.addEventListener("pointerdown", onPointerDown)
    return () => {
      element.removeEventListener("pointerdown", onPointerDown)
      element.removeEventListener("pointerenter", arm)
      element.removeEventListener("pointerdown", arm)
      stopDrag?.()
    }
  }, [section, pending])

  useEffect(() => {
    const element = ref.current
    if (
      !element ||
      !rowDragActive ||
      section === undefined ||
      pending ||
      !ordered
    )
      return undefined
    const gapAt = (clientY: number) => {
      const rect = element.getBoundingClientRect()
      return clientY < rect.top + rect.height / 2
        ? latest.current.ticket.id
        : (latest.current.nextId ?? "end")
    }
    return dropTargetForElements({
      element,
      canDrop: ({ source }) =>
        latest.current.drop?.accepts(source.data) ?? false,
      getData: ({ input }) => RowDropData.make({ gap: gapAt(input.clientY) })
    })
  }, [rowDragActive, section, pending, ordered])

  const landed = drop?.landed?.ids.includes(id) ? drop.landed : null

  return (
    <RowEnter
      ref={ref}
      enter={enter}
      inert={pending}
      aria-busy={pending}
      className={cn(
        "before:absolute before:inset-x-0 before:-top-0.5 before:-z-10 before:h-0.5 before:content-[''] after:absolute after:inset-x-0 after:-bottom-0.5 after:-z-10 after:h-0.5 after:content-['']",
        className,
        pending && "pointer-events-none",
        dragging && "opacity-40"
      )}
    >
      {flash}
      {children}
      {landed !== null && drop !== null && (
        <LandingFlash at={landed.at} onDone={drop.settle} />
      )}
      {rowDragActive && (
        <ActiveRowDropIndicators
          id={id}
          nextId={nextId}
          drop={drop}
          onDraggingChange={setDragging}
        />
      )}
    </RowEnter>
  )
}

export function useListRowAutoScroll(element: HTMLElement | null) {
  useEffect(() => {
    const root = element?.closest<HTMLElement>("[data-scroll-root]")
    if (!root) return undefined
    return autoScrollForElements({
      element: root,
      canScroll: ({ source }) => isRowDragData(source.data)
    })
  }, [element])
}
