import type { Signal } from "@lexical/extension"
import { $isListItemNode, $isListNode } from "@lexical/list"
import type { LexicalEditor, NodeKey } from "lexical"

import { $docBlocks } from "./doc-blocks"

export type HoveredBlock = Readonly<{
  key: NodeKey
  top: number
  left: number
}>

// How far left of the text the pointer still counts as over a block.
const REACH = 88
const HANDLE_HEIGHT = 24
const HANDLE_WIDTH = 46
const HANDLE_GAP = 4
// A bullet or number hangs this far left of a list item's text.
const MARKER = 22

type BlockBox = Readonly<{
  key: NodeKey
  element: HTMLElement
  list: "marker" | "check" | null
}>

function readBlockBoxes(editor: LexicalEditor) {
  return editor.getEditorState().read(() =>
    $docBlocks().flatMap((block) => {
      const element = editor.getElementByKey(block.getKey())
      if (element === null) return []
      const parent = block.getParent()
      const list = !$isListItemNode(block)
        ? null
        : $isListNode(parent) && parent.getListType() === "check"
          ? "check"
          : "marker"
      return [{ key: block.getKey(), element, list } satisfies BlockBox]
    })
  )
}

// The block at height `y`: the one it falls in, else the nearest.
function blockAt(boxes: ReadonlyArray<BlockBox>, y: number) {
  let best: Readonly<{ box: BlockBox; distance: number }> | null = null
  for (const box of boxes) {
    const rect = box.element.getBoundingClientRect()
    const distance = y < rect.top ? rect.top - y : Math.max(0, y - rect.bottom)
    if (best === null || distance < best.distance) best = { box, distance }
    if (distance === 0) break
  }
  return best?.box ?? null
}

// The handle's left edge beside text at `textLeft`, moved right to stay
// inside the page's `edge`; null where it would cover the text.
export const handleLeft = (textLeft: number, edge: number) => {
  const left = Math.max(textLeft - HANDLE_WIDTH - HANDLE_GAP, edge)
  return left + HANDLE_WIDTH > textLeft ? null : left
}

// Where the handle sits for a block: on its first line, left of its text.
function place(box: BlockBox, host: HTMLElement) {
  const rect = box.element.getBoundingClientRect()
  const page = host.closest("[data-scroll-root]")
  const left = handleLeft(
    rect.left - (box.list === "marker" ? MARKER : 0),
    page?.getBoundingClientRect().left ?? 0
  )
  if (left === null) return null
  const origin = host.getBoundingClientRect()
  const style = getComputedStyle(box.element)
  const line = Math.min(
    Number.parseFloat(style.lineHeight) || rect.height,
    rect.height
  )
  // A ticket's row, or a ticket list's first, is taller than a line of
  // text: when the block starts with one, the handle sits on its middle.
  const row = box.element
    .querySelector('[data-ticket-row] [data-slot="list-row"]')
    ?.getBoundingClientRect()
  const top =
    row !== undefined && row.top - rect.top < line
      ? row.top + row.height / 2 - HANDLE_HEIGHT / 2
      : rect.height < HANDLE_HEIGHT
        ? rect.top + rect.height / 2 - HANDLE_HEIGHT / 2
        : rect.top +
          (Number.parseFloat(style.paddingTop) || 0) +
          (line - HANDLE_HEIGHT) / 2
  return {
    key: box.key,
    top: top - origin.top,
    left: left - origin.left
  } satisfies HoveredBlock
}

// Follows the pointer to the block it's over and keeps `hovered` on it,
// unless `pinned` (a drag, or the handle's menu open) holds the handle still.
export function trackHover(
  editor: LexicalEditor,
  root: HTMLElement,
  hovered: Signal<HoveredBlock | null>,
  pinned: Signal<boolean>
) {
  const host = root.parentElement
  if (host === null) return () => {}
  let frame = 0
  let point: Readonly<{ x: number; y: number }> | null = null
  const update = () => {
    frame = 0
    if (point === null || pinned.value || !editor.isEditable()) return
    const rect = root.getBoundingClientRect()
    const inside =
      point.x >= rect.left - REACH &&
      point.x <= rect.right + 8 &&
      point.y >= rect.top - 4 &&
      point.y <= rect.bottom + 4
    const box = inside ? blockAt(readBlockBoxes(editor), point.y) : null
    hovered.value = box === null ? null : place(box, host)
  }
  const onMove = (event: PointerEvent) => {
    // Over the handle itself, it stays where it is.
    if (
      event.target instanceof Element &&
      event.target.closest("[data-doc-block-handle]") !== null
    )
      return
    point = { x: event.clientX, y: event.clientY }
    if (frame === 0) frame = requestAnimationFrame(update)
  }
  // Typing hides the handle until the pointer moves again, like Notion.
  const onKey = (event: KeyboardEvent) => {
    if (pinned.value) return
    if (event.key.length === 1 || event.key === "Enter") hovered.value = null
  }
  const onScroll = () => {
    if (frame === 0) frame = requestAnimationFrame(update)
  }
  window.addEventListener("pointermove", onMove, { passive: true })
  window.addEventListener("scroll", onScroll, true)
  root.addEventListener("keydown", onKey)
  return () => {
    cancelAnimationFrame(frame)
    window.removeEventListener("pointermove", onMove)
    window.removeEventListener("scroll", onScroll, true)
    root.removeEventListener("keydown", onKey)
    hovered.value = null
  }
}
