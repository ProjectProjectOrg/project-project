import {
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  type LexicalEditor,
  type LexicalNode
} from "lexical"
import { useEffect } from "react"

const adjacentNode = (direction: "previous" | "next") => {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null
  const anchor = selection.anchor
  const node = anchor.getNode()
  if (anchor.type === "text") {
    if (direction === "previous") {
      return anchor.offset === 0 ? node.getPreviousSibling() : null
    }
    return anchor.offset === node.getTextContentSize()
      ? node.getNextSibling()
      : null
  }
  if (!$isElementNode(node)) return null
  const index = direction === "previous" ? anchor.offset - 1 : anchor.offset
  return node.getChildAtIndex(index)
}

/** Puts the caret on the far side of a chip: before it, or after it. */
const $stepOver = (chip: LexicalNode, side: "before" | "after") => {
  const sibling =
    side === "before" ? chip.getPreviousSibling() : chip.getNextSibling()
  if ($isTextNode(sibling)) {
    const offset = side === "before" ? sibling.getTextContentSize() : 0
    sibling.select(offset, offset)
    return
  }
  const index = chip.getIndexWithinParent() + (side === "before" ? 0 : 1)
  chip.getParentOrThrow().select(index, index)
}

/**
 * Inline chips (mentions, template fields) behave like one character:
 * the arrows step over a chip beside the caret, and Backspace and Delete
 * remove it in one press. Browsers' own caret movement gets stuck on a
 * non-editable inline element, most of all at the start of a line or
 * between two chips, so the editor moves the caret itself.
 */
export function useInlineChipKeys(
  editor: LexicalEditor,
  isChip: (node: LexicalNode | null) => boolean
) {
  useEffect(() => {
    const remove = (target: LexicalNode | null) => {
      if (target === null || !isChip(target)) return false
      target.remove()
      return true
    }
    const removeBackspace = editor.registerCommand(
      KEY_BACKSPACE_COMMAND,
      (event) => {
        const removed = remove(adjacentNode("previous"))
        if (removed) event.preventDefault()
        return removed
      },
      COMMAND_PRIORITY_LOW
    )
    const removeDelete = editor.registerCommand(
      KEY_DELETE_COMMAND,
      (event) => {
        const removed = remove(adjacentNode("next"))
        if (removed) event.preventDefault()
        return removed
      },
      COMMAND_PRIORITY_LOW
    )
    const step =
      (direction: "previous" | "next") => (event: KeyboardEvent | null) => {
        if (event?.shiftKey || event?.altKey || event?.metaKey) return false
        const target = adjacentNode(direction)
        if (target === null || !isChip(target)) return false
        event?.preventDefault()
        $stepOver(target, direction === "previous" ? "before" : "after")
        return true
      }
    const removeLeft = editor.registerCommand(
      KEY_ARROW_LEFT_COMMAND,
      step("previous"),
      COMMAND_PRIORITY_LOW
    )
    const removeRight = editor.registerCommand(
      KEY_ARROW_RIGHT_COMMAND,
      step("next"),
      COMMAND_PRIORITY_LOW
    )
    return () => {
      removeBackspace()
      removeDelete()
      removeLeft()
      removeRight()
    }
  }, [editor, isChip])
}
