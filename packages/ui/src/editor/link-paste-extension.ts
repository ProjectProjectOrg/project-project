import { $isCodeNode } from "@lexical/code-core"
import { TOGGLE_LINK_COMMAND } from "@lexical/link"
import { $findMatchingParent } from "@lexical/utils"
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  PASTE_COMMAND,
  defineExtension
} from "lexical"

const URL = /^(https?:\/\/|mailto:)\S+$/i

// A URL pasted over selected text links that text, like Notion and Linear,
// instead of replacing it. Ahead of the paste handlers that turn a Figma,
// Paper or ticket URL into a chip: with text selected, a link is meant.
export const LinkPasteExtension = defineExtension({
  name: "@pp/link-paste",
  register: (editor) =>
    editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent)) return false
        const url = event.clipboardData?.getData("text/plain").trim() ?? ""
        if (!URL.test(url)) return false
        const selection = $getSelection()
        if (!$isRangeSelection(selection) || selection.isCollapsed())
          return false
        if (
          selection
            .getNodes()
            .some((node) => $findMatchingParent(node, $isCodeNode) !== null)
        )
          return false
        event.preventDefault()
        return editor.dispatchCommand(TOGGLE_LINK_COMMAND, url)
      },
      COMMAND_PRIORITY_CRITICAL
    )
})
