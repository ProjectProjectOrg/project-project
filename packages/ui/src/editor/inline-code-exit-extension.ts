import {
  $getPreviousSelection,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  SELECTION_CHANGE_COMMAND,
  defineExtension,
  type LexicalEditor
} from "lexical"

function $caretAtInlineCodeEnd() {
  const selection = $getSelection()
  if (
    !$isRangeSelection(selection) ||
    !selection.isCollapsed() ||
    !selection.hasFormat("code")
  )
    return null
  const previous = $getPreviousSelection()
  if (
    $isRangeSelection(previous) &&
    previous.isCollapsed() &&
    previous.anchor.is(selection.anchor)
  )
    return null
  const node = selection.anchor.getNode()
  if (
    !$isTextNode(node) ||
    node.isDirty() ||
    !node.hasFormat("code") ||
    selection.anchor.offset !== node.getTextContentSize()
  )
    return null
  const next = node.getNextSibling()
  return $isTextNode(next) && next.hasFormat("code") ? null : selection
}

export const InlineCodeExitExtension = defineExtension({
  name: "@pp/inline-code-exit",
  register: (editor: LexicalEditor) =>
    editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () => {
        $caretAtInlineCodeEnd()?.toggleFormat("code")
        return false
      },
      COMMAND_PRIORITY_LOW
    )
})
