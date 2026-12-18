import { $isCodeNode } from "@lexical/code-core"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createMentionNode } from "@pp/editor-schema/mentions/mention-node"
import {
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  PASTE_COMMAND
} from "lexical"
import { useEffect } from "react"

import { useMentionScope } from "./scope"
import { pastedTicketMention } from "./ticket-paste"

// Pasting a ticket's key or link makes it a ticket chip, except in code.
export function TicketPastePlugin() {
  const [editor] = useLexicalComposerContext()
  const scope = useMentionScope()

  useEffect(() => {
    if (scope === null) return undefined
    return editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent)) return false
        if (event.clipboardData?.files.length) return false
        const text = event.clipboardData?.getData("text/plain").trim()
        if (!text || /\s/u.test(text)) return false
        const id = pastedTicketMention(text, scope, window.location.origin)
        if (id === null) return false
        const inCode = editor.getEditorState().read(() => {
          const selection = $getSelection()
          if (!$isRangeSelection(selection)) return false
          const anchor = selection.anchor.getNode()
          return [anchor, ...anchor.getParents()].some($isCodeNode)
        })
        if (inCode) return false
        event.preventDefault()
        editor.update(() => {
          $insertNodes([$createMentionNode("ticket", id, id)])
        })
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
  }, [editor, scope])

  return null
}
