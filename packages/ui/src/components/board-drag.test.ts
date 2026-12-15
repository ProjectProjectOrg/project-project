// @vitest-environment jsdom
import {
  draggable,
  dropTargetForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import {
  BoardCardDragData,
  BoardColumnDropData,
  BoardDropData,
  useBoardCardDrag,
  useBoardCardDrop
} from "./board-drag"

afterEach(cleanup)

it("uses the latest committed board when a card is dropped after an update", () => {
  const card = document.createElement("div")
  const column = document.createElement("div")
  document.body.append(card, column)
  const stopDrag = draggable({
    element: card,
    getInitialData: () => BoardCardDragData.make({ id: "T-1", status: "todo" })
  })
  const stopDrop = dropTargetForElements({
    element: column,
    getData: () => BoardColumnDropData.make({ status: "done" })
  })
  const moved =
    vi.fn<(id: string, status: string, order: ReadonlyArray<string>) => void>()
  const { rerender } = renderHook(
    ({ order }) =>
      useBoardCardDrop(true, (source, target) =>
        moved(source.id, target.status, order)
      ),
    { initialProps: { order: ["T-2"] } }
  )
  const dataTransfer = {
    setData: () => {},
    setDragImage: () => {},
    types: new Array<string>()
  }
  try {
    fireEvent.dragStart(card, { dataTransfer })
    rerender({ order: ["T-2", "T-3"] })
    fireEvent.dragEnter(column, { dataTransfer })
    fireEvent.dragOver(column, { dataTransfer })
    fireEvent.drop(column, { dataTransfer })
    expect(moved).toHaveBeenCalledExactlyOnceWith("T-1", "done", ["T-2", "T-3"])
  } finally {
    stopDrop()
    stopDrag()
    card.remove()
    column.remove()
  }
})

it("arms card dragging on pointer enter and activates card drop targets during a drag", () => {
  const sourceSlot = document.createElement("div")
  const sourceCard = document.createElement("div")
  sourceSlot.append(sourceCard)
  const targetSlot = document.createElement("div")
  const targetCard = document.createElement("div")
  targetSlot.append(targetCard)
  document.body.append(sourceSlot, targetSlot)

  const dropped =
    vi.fn<(id: string, targetTag: string, targetId?: string) => void>()
  const dataTransfer = {
    setData: () => {},
    setDragImage: () => {},
    types: new Array<string>()
  }

  try {
    renderHook(() => {
      useBoardCardDrag({
        slot: { current: sourceSlot },
        card: { current: sourceCard },
        id: "T-1",
        status: "todo",
        enabled: true,
        ordered: true
      })
      useBoardCardDrag({
        slot: { current: targetSlot },
        card: { current: targetCard },
        id: "T-2",
        status: "todo",
        enabled: true,
        ordered: true
      })
      useBoardCardDrop(true, (source, target) =>
        dropped(
          source.id,
          target._tag,
          BoardDropData.guards.card(target) ? target.id : undefined
        )
      )
    })

    expect(sourceCard.getAttribute("draggable")).toBeNull()
    expect(targetCard.getAttribute("draggable")).toBeNull()

    fireEvent.pointerEnter(sourceCard)
    expect(sourceCard.getAttribute("draggable")).toBe("true")
    expect(targetCard.getAttribute("draggable")).toBeNull()

    act(() => {
      fireEvent.dragStart(sourceCard, { dataTransfer })
    })
    fireEvent.dragEnter(targetSlot, { dataTransfer })
    fireEvent.dragOver(targetSlot, { dataTransfer })
    act(() => {
      fireEvent.drop(targetSlot, { dataTransfer })
    })

    expect(dropped).toHaveBeenCalledExactlyOnceWith("T-1", "card", "T-2")
  } finally {
    sourceSlot.remove()
    targetSlot.remove()
  }
})
