import { $isListItemNode, $isListNode } from "@lexical/list"
import { $getNodeByKey, type LexicalEditor, type NodeKey } from "lexical"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { Button } from "../../components/button"
import { GripVertical, Plus } from "../../components/icons"
import { TooltipGroupTrigger } from "../../components/tooltip"
import { cn } from "../../lib/utils"
import { m } from "../messages"
import { DocBlockMenu } from "./doc-block-menu"
import type { BlockSelection } from "./doc-block-selection"
import { $docBlocks, $lineBelowDocBlock, $placeDocBlocks } from "./doc-blocks"
import { useDocBlockDrag } from "./use-doc-block-drag"

export type HoveredBlock = Readonly<{
  key: NodeKey
  top: number
  left: number
}>

// How far left of the text the pointer still counts as over a block.
const REACH = 88
const HANDLE_HEIGHT = 24
const HANDLE_WIDTH = 46
// A bullet or number hangs this far left of a list item's text.
const MARKER = 22

export type BlockBox = Readonly<{
  key: NodeKey
  element: HTMLElement
  list: "marker" | "check" | null
}>

export function readBlockBoxes(editor: LexicalEditor) {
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
export function blockAt(boxes: ReadonlyArray<BlockBox>, y: number) {
  let best: Readonly<{ box: BlockBox; distance: number }> | null = null
  for (const box of boxes) {
    const rect = box.element.getBoundingClientRect()
    const distance = y < rect.top ? rect.top - y : Math.max(0, y - rect.bottom)
    if (best === null || distance < best.distance) best = { box, distance }
    if (distance === 0) break
  }
  return best?.box ?? null
}

// Where the handle sits for a block: on its first line, left of its text.
function place(box: BlockBox, host: HTMLElement) {
  const rect = box.element.getBoundingClientRect()
  const origin = host.getBoundingClientRect()
  const style = getComputedStyle(box.element)
  const line = Math.min(
    Number.parseFloat(style.lineHeight) || rect.height,
    rect.height
  )
  const top =
    rect.height < HANDLE_HEIGHT
      ? rect.top + rect.height / 2 - HANDLE_HEIGHT / 2
      : rect.top +
        (Number.parseFloat(style.paddingTop) || 0) +
        (line - HANDLE_HEIGHT) / 2
  const textLeft = rect.left - (box.list === "marker" ? MARKER : 0)
  return {
    key: box.key,
    top: top - origin.top,
    left: textLeft - origin.left - HANDLE_WIDTH - 4
  } satisfies HoveredBlock
}

export function DocBlockHandle({
  editor,
  selection
}: Readonly<{ editor: LexicalEditor; selection: BlockSelection }>) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [hovered, setHovered] = useState<HoveredBlock | null>(null)
  const [menu, setMenu] = useState<ReadonlyArray<NodeKey> | null>(null)
  const gripRef = useRef<HTMLButtonElement>(null)
  const handleRef = useRef<HTMLDivElement>(null)
  const drag = useDocBlockDrag({ editor, host, selection })
  const isDragging = drag.active
  // The handle anchors its menu, so it stays put while the menu is open.
  const menuOpen = menu !== null

  useEffect(
    () =>
      editor.registerRootListener((root) =>
        setHost(root?.parentElement ?? null)
      ),
    [editor]
  )

  useEffect(() => {
    const root = editor.getRootElement()
    if (host === null || root === null) return undefined
    let frame = 0
    let point: Readonly<{ x: number; y: number }> | null = null
    const update = () => {
      frame = 0
      if (point === null || isDragging() || menuOpen) return
      const rect = root.getBoundingClientRect()
      const inside =
        point.x >= rect.left - REACH &&
        point.x <= rect.right + 8 &&
        point.y >= rect.top - 4 &&
        point.y <= rect.bottom + 4
      if (!inside) {
        setHovered(null)
        return
      }
      const box = blockAt(readBlockBoxes(editor), point.y)
      setHovered(box === null ? null : place(box, host))
    }
    const onMove = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        handleRef.current?.contains(event.target)
      )
        return
      point = { x: event.clientX, y: event.clientY }
      if (frame === 0) frame = requestAnimationFrame(update)
    }
    // Typing hides the handle until the pointer moves again, like Notion.
    const onKey = (event: KeyboardEvent) => {
      if (menuOpen) return
      if (event.key.length === 1 || event.key === "Enter") setHovered(null)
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
    }
  }, [editor, host, isDragging, menuOpen])

  if (host === null) return null

  const addBelow = (above: boolean) => {
    if (hovered === null) return
    const key = hovered.key
    editor.update(() => {
      const block = $getNodeByKey(key)
      if (block === null) return
      selection.set([])
      const line = $lineBelowDocBlock(block)
      if (above) $placeDocBlocks([line], block, "before")
      line.selectStart().insertText("/")
    })
    editor.focus()
  }

  const openMenu = () => {
    if (hovered === null) return
    const key = hovered.key
    const keys = selection.keys().includes(key) ? selection.keys() : [key]
    editor.update(() => {
      const blocks = keys
        .map((k) => $getNodeByKey(k))
        .filter((node) => node !== null)
      selection.$select(blocks)
    })
    editor.getRootElement()?.focus({ preventScroll: true })
    setMenu(keys)
  }

  const shown = hovered
  return createPortal(
    <>
      {shown !== null && (
        <div
          ref={handleRef}
          data-doc-block-handle=""
          className={cn(
            "pointer-events-auto absolute z-10 flex items-center gap-px motion-safe:transition-[top] motion-safe:duration-75",
            drag.active() && "pointer-events-none opacity-0"
          )}
          style={{ top: shown.top, left: shown.left }}
        >
          <TooltipGroupTrigger
            tooltip={m.editor_doc_block_add_tooltip()}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                tabIndex={-1}
                aria-label={m.editor_doc_block_add_tooltip()}
                className="h-6 w-5.5 [&_svg]:size-4"
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => addBelow(event.altKey)}
              />
            }
          >
            <Plus strokeWidth={1.75} />
          </TooltipGroupTrigger>
          <TooltipGroupTrigger
            tooltip={m.editor_doc_block_grip_tooltip()}
            disabled={menu !== null}
            render={
              <Button
                ref={gripRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                tabIndex={-1}
                aria-label={m.editor_doc_block_grip_tooltip()}
                aria-haspopup="menu"
                aria-expanded={menu !== null}
                className="h-6 w-5 cursor-grab touch-none [&_svg]:size-4"
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) =>
                  drag.start(event, shown.key, () => openMenu())
                }
              />
            }
          >
            <GripVertical strokeWidth={1.75} />
          </TooltipGroupTrigger>
        </div>
      )}
      {drag.indicator !== null && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 h-0.5 rounded-full bg-state-info"
          style={{
            top: drag.indicator.top - 1,
            left: drag.indicator.left,
            width: drag.indicator.width
          }}
        />
      )}
      <DocBlockMenu
        editor={editor}
        selection={selection}
        keys={menu}
        anchor={gripRef}
        onClose={() => {
          setMenu(null)
          editor.getRootElement()?.focus({ preventScroll: true })
        }}
      />
    </>,
    host
  )
}
