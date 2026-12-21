import { $isHeadingNode, $isQuoteNode } from "@lexical/rich-text"
import { $findMatchingParent } from "@lexical/utils"
import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_BACKSPACE_COMMAND,
  defineExtension
} from "lexical"

// Backspace at the very start of a heading or quote turns it back into
// text, like Notion, instead of merging it into the block above.
function $unwrapAtStart() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const { anchor } = selection
  if (anchor.offset !== 0) return false
  const node = anchor.getNode()
  const block = $findMatchingParent(
    node,
    (candidate) => $isHeadingNode(candidate) || $isQuoteNode(candidate)
  )
  if (block === null) return false
  const first = block.getFirstDescendant()
  if (!node.is(block) && !node.is(first)) return false
  const paragraph = $createParagraphNode()
  block.replace(paragraph, true)
  paragraph.selectStart()
  return true
}

export const BlockStartBackspaceExtension = defineExtension({
  name: "@pp/block-start-backspace",
  register: (editor) =>
    editor.registerCommand(
      KEY_BACKSPACE_COMMAND,
      (event) => {
        if (!$unwrapAtStart()) return false
        event?.preventDefault()
        return true
      },
      COMMAND_PRIORITY_LOW
    )
})
