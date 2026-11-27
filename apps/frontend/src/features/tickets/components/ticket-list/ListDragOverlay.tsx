import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import type { DragLocationHistory } from "@atlaskit/pragmatic-drag-and-drop/types"
import type { Ticket, TicketId } from "@pp/shared"
import { useItemListKeyboard } from "@pp/ui/item-list"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"

import { isRowDragData } from "@/features/tickets/lib/rowDragData"
import { compareByRank } from "@/features/tickets/lib/ticketRank"

import { RowDragPreview } from "./RowDragPreview"

const GRAB_X = 24
const MAX_GRAB_Y = 24

type Drag = Readonly<{
  ticket: Pick<Ticket, "id" | "type" | "title" | "priority">
  ids: ReadonlyArray<TicketId>
  grabY: number
  x: number
  y: number
}>

export function ListDragOverlay() {
  const [drag, setDrag] = useState<Drag | null>(null)
  const ignoreHover = useItemListKeyboard().ignoreHoverUntilMouseMoves

  useEffect(() => {
    const follow = ({
      location
    }: Readonly<{ location: DragLocationHistory }>) =>
      setDrag(
        (current) =>
          current && {
            ...current,
            x: location.current.input.clientX,
            y: location.current.input.clientY
          }
      )
    return monitorForElements({
      canMonitor: ({ source }) => isRowDragData(source.data),
      onDragStart: ({ source, location }) => {
        const data = source.data
        if (!isRowDragData(data)) return
        const { clientX, clientY } = location.current.input
        setDrag({
          ticket: {
            id: data.rows[0].id,
            type: data.rows[0].ticketType,
            title: data.title,
            priority: data.priority
          },
          ids: data.rows.toSorted(compareByRank).map(({ id }) => id),
          grabY: Math.min(
            MAX_GRAB_Y,
            clientY - source.element.getBoundingClientRect().top
          ),
          x: clientX,
          y: clientY
        })
      },
      onDrag: follow,
      onDrop: () => {
        setDrag(null)
        ignoreHover()
      }
    })
  }, [ignoreHover])

  if (drag === null) return null
  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-50"
      style={{
        transform: `translate(${drag.x - GRAB_X}px, ${drag.y - drag.grabY}px)`
      }}
    >
      <RowDragPreview ticket={drag.ticket} ids={drag.ids} />
    </div>,
    document.body
  )
}
