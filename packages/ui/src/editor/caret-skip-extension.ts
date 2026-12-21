import { mergeRegister } from "@lexical/utils"
import {
  $getNearestNodeFromDOMNode,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ARROW_UP_COMMAND,
  defineExtension,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type PointType
} from "lexical"

type Side = "before" | "after"

const $isBlockEmbed = (node: LexicalNode | null) =>
  $isDecoratorNode(node) && !node.isInline()

// The first block past the embeds (dividers and the like) on `side`, or
// null when only embeds follow.
function $pastEmbeds(block: LexicalNode, side: Side) {
  const step = (node: LexicalNode) =>
    side === "after" ? node.getNextSibling() : node.getPreviousSibling()
  let next = step(block)
  if (!$isBlockEmbed(next)) return null
  while (next !== null && $isBlockEmbed(next)) next = step(next)
  return $isElementNode(next) ? next : null
}

// A collapsed caret, unless a typeahead menu (slash, mentions) owns the
// arrows.
function $caret(editor: LexicalEditor, event: KeyboardEvent) {
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey)
    return null
  if (editor.getRootElement()?.hasAttribute("aria-controls")) return null
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null
  return selection
}

function caretRect() {
  const range = getSelection()?.rangeCount
    ? getSelection()?.getRangeAt(0)
    : null
  const rect = range?.getClientRects()[0] ?? null
  if (rect !== null) return rect
  const node = range?.startContainer
  const element = node instanceof Element ? node : node?.parentElement
  return element?.getBoundingClientRect() ?? null
}

// Whether the caret sits on the first (up) or last (down) line of
// `element`: past it, the browser would leave the element.
export function caretOnEdgeLine(element: HTMLElement, side: Side) {
  const caret = caretRect()
  if (caret === null) return false
  const box = element.getBoundingClientRect()
  const line = Math.max(caret.height, 1)
  return side === "before"
    ? caret.top - box.top < line * 0.75
    : box.bottom - caret.bottom < line * 0.75
}

function $atEdge(block: ElementNode, point: PointType, side: Side) {
  const node = point.getNode()
  if (side === "before")
    return (
      point.offset === 0 &&
      (node.is(block) || node.is(block.getFirstDescendant()))
    )
  if (node.is(block)) return point.offset === block.getChildrenSize()
  return (
    node.is(block.getLastDescendant()) &&
    point.offset === node.getTextContentSize()
  )
}

// The caret on `target`'s nearest line, at column `x`.
function $caretInto(
  editor: LexicalEditor,
  target: ElementNode,
  side: Side,
  x: number
) {
  const element = editor.getElementByKey(target.getKey())
  if (element === null) return
  const box = element.getBoundingClientRect()
  const y = side === "after" ? box.top + 4 : box.bottom - 4
  const left = Math.min(Math.max(x, box.left + 1), box.right - 1)
  const point = document.caretPositionFromPoint?.(left, y)
  const node =
    point && element.contains(point.offsetNode)
      ? $getNearestNodeFromDOMNode(point.offsetNode)
      : null
  if ($isTextNode(node)) node.select(point?.offset, point?.offset)
  else if (side === "after") target.selectStart()
  else target.selectEnd()
}

// Dividers and other embeds between blocks hold no caret: the arrows go
// past them to the text on the other side, keeping the column for up and
// down, instead of stalling on the embed or jumping to a line's start.
export const CaretSkipExtension = defineExtension({
  name: "@pp/caret-skip",
  register: (editor) => {
    const vertical = (side: Side) => (event: KeyboardEvent) => {
      const selection = $caret(editor, event)
      if (selection === null) return false
      const block = selection.anchor.getNode().getTopLevelElement()
      if (block === null) return false
      const target = $pastEmbeds(block, side)
      const element = editor.getElementByKey(block.getKey())
      if (target === null || element === null) return false
      if (!caretOnEdgeLine(element, side)) return false
      const x = caretRect()?.left ?? 0
      event.preventDefault()
      $caretInto(editor, target, side, x)
      return true
    }
    const horizontal = (side: Side) => (event: KeyboardEvent) => {
      const selection = $caret(editor, event)
      if (selection === null) return false
      const block = selection.anchor.getNode().getTopLevelElement()
      if (block === null) return false
      if (!$atEdge(block, selection.anchor, side)) return false
      const target = $pastEmbeds(block, side)
      if (target === null) return false
      event.preventDefault()
      if (side === "before") target.selectEnd()
      else target.selectStart()
      return true
    }
    return mergeRegister(
      editor.registerCommand(
        KEY_ARROW_UP_COMMAND,
        vertical("before"),
        COMMAND_PRIORITY_LOW
      ),
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        vertical("after"),
        COMMAND_PRIORITY_LOW
      ),
      editor.registerCommand(
        KEY_ARROW_LEFT_COMMAND,
        horizontal("before"),
        COMMAND_PRIORITY_LOW
      ),
      editor.registerCommand(
        KEY_ARROW_RIGHT_COMMAND,
        horizontal("after"),
        COMMAND_PRIORITY_LOW
      )
    )
  }
})
