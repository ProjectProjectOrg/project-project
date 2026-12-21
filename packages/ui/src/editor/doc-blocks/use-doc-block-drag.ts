import { $isListItemNode, $isListNode } from "@lexical/list"
import {
  $getNodeByKey,
  $getRoot,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey
} from "lexical"
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type PointerEvent
} from "react"

import type { BlockSelection } from "./doc-block-selection"
import { $docBlocks, $docBlocksByKey, $placeDocBlocks } from "./doc-blocks"
import type { DocBlocks } from "./doc-blocks-extension"

// How far the pointer moves before a press on the grip becomes a drag.
const DRAG_DISTANCE = 4
// Within this of the scroller's top or bottom edge, a drag scrolls it.
const SCROLL_EDGE = 56
const SCROLL_STEP = 14

type Drop = Readonly<{ key: NodeKey; side: "before" | "after" }>
type Indicator = Readonly<{ top: number; left: number; width: number }>

type Press = {
  keys: ReadonlyArray<NodeKey>
  x: number
  y: number
  active: boolean
  drop: Drop | null
  onClick: () => void
}

const scrollerOf = (element: HTMLElement) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    )
      return node
  }
  return null
}

// Removes lists, and the list items that held them, a move left empty.
function $pruneEmptyLists(parents: ReadonlyArray<LexicalNode | null>) {
  for (const parent of parents) {
    let node = parent
    while (
      node !== null &&
      node.isAttached() &&
      ($isListNode(node) || $isListItemNode(node)) &&
      node.getChildrenSize() === 0
    ) {
      const up = node.getParent()
      node.remove()
      node = up
    }
  }
}

// The blocks a drag can land beside: list items for list items, the doc's
// top-level blocks (a whole list being one) for anything else.
function $dropTargets(listItems: boolean, dragged: ReadonlySet<NodeKey>) {
  const targets = listItems
    ? $docBlocks().filter($isListItemNode)
    : $getRoot().getChildren()
  return targets.filter((node) => !dragged.has(node.getKey()))
}

export function useDocBlockDrag({
  editor,
  host,
  selection,
  pin
}: Readonly<{
  editor: LexicalEditor
  host: HTMLElement | null
  selection: BlockSelection
  pin: DocBlocks["pin"]
}>) {
  const [indicator, setIndicator] = useState<Indicator | null>(null)
  const press = useRef<Press | null>(null)
  const active = useCallback(() => press.current?.active ?? false, [])

  return useMemo(() => {
    const finish = () => {
      const root = editor.getRootElement()
      root?.querySelectorAll("[data-block-dragging]").forEach((element) => {
        element.removeAttribute("data-block-dragging")
      })
      press.current = null
      pin(false)
      setIndicator(null)
    }

    const begin = (current: Press) => {
      current.active = true
      pin(true)
      for (const key of current.keys)
        editor.getElementByKey(key)?.setAttribute("data-block-dragging", "")
    }

    const track = (current: Press, y: number) => {
      const root = editor.getRootElement()
      if (root === null || host === null) return
      const scroller = scrollerOf(root)
      if (scroller !== null) {
        const edges = scroller.getBoundingClientRect()
        if (y < edges.top + SCROLL_EDGE) scroller.scrollTop -= SCROLL_STEP
        else if (y > edges.bottom - SCROLL_EDGE)
          scroller.scrollTop += SCROLL_STEP
      }
      const targets = editor.getEditorState().read(() => {
        const dragged = $docBlocksByKey(current.keys)
        const listItems = dragged.every($isListItemNode)
        return $dropTargets(
          listItems,
          new Set(dragged.map((node) => node.getKey()))
        ).map((node) => ({ key: node.getKey(), listItem: listItems }))
      })
      let best: Readonly<{
        drop: Drop
        rect: DOMRect
        listItem: boolean
        distance: number
      }> | null = null
      for (const target of targets) {
        const element = editor.getElementByKey(target.key)
        if (element === null) continue
        const rect = element.getBoundingClientRect()
        const middle = rect.top + rect.height / 2
        const distance = Math.abs(y - middle) - rect.height / 2
        if (best === null || distance < best.distance)
          best = {
            drop: { key: target.key, side: y < middle ? "before" : "after" },
            rect,
            listItem: target.listItem,
            distance
          }
      }
      current.drop = best?.drop ?? null
      if (best === null) {
        setIndicator(null)
        return
      }
      const origin = host.getBoundingClientRect()
      const edge =
        best.drop.side === "before" ? best.rect.top : best.rect.bottom
      const left = best.rect.left - (best.listItem ? 22 : 0) - origin.left
      setIndicator({
        top: edge - origin.top,
        left,
        width: root.getBoundingClientRect().right - origin.left - left
      })
    }

    const drop = (current: Press) => {
      const target = current.drop
      if (target === null) return
      editor.update(() => {
        const ordered = $docBlocks()
        const chosen = new Set(current.keys)
        const blocks = ordered.filter((block) => chosen.has(block.getKey()))
        const anchor = $getNodeByKey(target.key)
        if (anchor === null || blocks.length === 0) return
        const parents = blocks.map((block) => block.getParent())
        $placeDocBlocks(blocks, anchor, target.side)
        $pruneEmptyLists(parents)
        selection.$select(blocks)
      })
      editor.getRootElement()?.focus({ preventScroll: true })
    }

    const start = (
      event: PointerEvent<HTMLElement>,
      key: NodeKey,
      onClick: () => void
    ) => {
      if (event.button !== 0) return
      event.preventDefault()
      const button = event.currentTarget
      button.setPointerCapture(event.pointerId)
      const selected = selection.keys()
      press.current = {
        keys: selected.includes(key) ? selected : [key],
        x: event.clientX,
        y: event.clientY,
        active: false,
        drop: null,
        onClick
      }
      const onMove = (move: globalThis.PointerEvent) => {
        const current = press.current
        if (current === null) return
        if (
          !current.active &&
          Math.hypot(move.clientX - current.x, move.clientY - current.y) <
            DRAG_DISTANCE
        )
          return
        if (!current.active) begin(current)
        track(current, move.clientY)
      }
      const onKey = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Escape") return
        keyEvent.preventDefault()
        keyEvent.stopPropagation()
        stop()
      }
      const stop = () => {
        button.removeEventListener("pointermove", onMove)
        button.removeEventListener("pointerup", onUp)
        button.removeEventListener("pointercancel", stop)
        window.removeEventListener("keydown", onKey, true)
        finish()
      }
      const onUp = () => {
        const current = press.current
        stop()
        if (current === null) return
        if (current.active) drop(current)
        else current.onClick()
      }
      button.addEventListener("pointermove", onMove)
      button.addEventListener("pointerup", onUp)
      button.addEventListener("pointercancel", stop)
      window.addEventListener("keydown", onKey, true)
    }

    return { start, indicator, active }
  }, [editor, host, selection, pin, indicator, active])
}
