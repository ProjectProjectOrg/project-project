import { $isCodeNode } from "@lexical/code-core"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createMentionNode } from "@pp/editor-schema/mentions/mention-node"
import {
  $createTicketListNode,
  ticketListTarget
} from "@pp/editor-schema/ticket-list-node"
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

// Pasting a ticket's key or link makes it a ticket chip, and a link to this
// org's backlog a ticket list, except in code.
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
        const list = ticketListTarget(text)
        const $node =
          id !== null
            ? () => $createMentionNode("ticket", id, id)
            : list?.origin === window.location.origin &&
                list.orgSlug === scope.orgSlug
              ? () => $createTicketListNode(text)
              : null
        if ($node === null) return false
        const inCode = editor.getEditorState().read(() => {
          const selection = $getSelection()
          if (!$isRangeSelection(selection)) return false
          const anchor = selection.anchor.getNode()
          return [anchor, ...anchor.getParents()].some($isCodeNode)
        })
        if (inCode) return false
        event.preventDefault()
        editor.update(() => {
          $insertNodes([$node()])
        })
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
  }, [editor, scope])

  return null
}
