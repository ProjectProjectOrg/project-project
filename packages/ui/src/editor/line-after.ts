import { $isCodeNode } from "@lexical/code-core"
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isLineBreakNode,
  $isParagraphNode,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_ARROW_DOWN_COMMAND,
  defineExtension,
  type LexicalNode
} from "lexical"

// Puts the caret on a line of text after `block`: the empty line already
// there, or a new one.
function $lineAfter(block: LexicalNode) {
  const next = block.getNextSibling()
  if ($isParagraphNode(next) && next.isEmpty()) return next.selectStart()
  const paragraph = $createParagraphNode()
  block.insertAfter(paragraph)
  return paragraph.selectStart()
}

// Where a click below the document lands: the end of its last line when
// that's text, or a new line after a block you can't type after (a code
// block, a table, an embed).
export function $selectDocumentEnd() {
  const last = $getRoot().getLastChild()
  if (last === null || $isParagraphNode(last)) $getRoot().selectEnd()
  else $lineAfter(last)
}

// The code block holding a collapsed caret on its last line.
function $codeAtLastLine() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null
  const { anchor } = selection
  const node = anchor.getNode()
  if ($isCodeNode(node))
    return node
      .getChildren()
      .slice(anchor.offset)
      .some((child) => $isLineBreakNode(child))
      ? null
      : node
  const code = node.getParent()
  if (!$isCodeNode(code)) return null
  return node.getNextSiblings().some((sibling) => $isLineBreakNode(sibling))
    ? null
    : code
}

// ArrowDown on a code block's last line, with nothing after the block,
// leaves it for a new line of text: otherwise the caret is stuck inside.
export const CodeExitExtension = defineExtension({
  name: "@pp/code-exit",
  register: (editor) =>
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => {
        if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey)
          return false
        const code = $codeAtLastLine()
        if (code === null || code.getNextSibling() !== null) return false
        event.preventDefault()
        $lineAfter(code)
        return true
      },
      COMMAND_PRIORITY_LOW
    )
})
