import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { TicketId } from "@pp/shared"
import { COMMAND_PRIORITY_EDITOR, type NodeKey } from "lexical"
import { useEffect, useEffectEvent, useRef } from "react"

import {
  $attachTicket,
  $ticketSource,
  MAKE_TICKET_COMMAND
} from "./make-ticket"

// Makes a ticket from the line under the cursor and, once it exists, ends
// the line with its chip. The app creates the ticket (and says why when it
// can't); null means nothing was made. The app binds its key, as one of its
// own hotkeys, to MAKE_TICKET_COMMAND.
export function MakeTicketPlugin({
  create
}: Readonly<{ create: (title: string) => Promise<TicketId | null> }>) {
  const [editor] = useLexicalComposerContext()
  const createTicket = useEffectEvent(create)
  // Lines whose ticket is being made: pressing again before it lands would
  // make a second ticket for the same line.
  const making = useRef(new Set<NodeKey>())

  useEffect(
    () =>
      editor.registerCommand(
        MAKE_TICKET_COMMAND,
        () => {
          const source = editor.read($ticketSource)
          if (source === null || !editor.isEditable()) return false
          if (making.current.has(source.key)) return true
          making.current.add(source.key)
          void createTicket(source.title)
            .then((ticketId) => {
              if (ticketId !== null)
                editor.update(() => $attachTicket(source.key, ticketId))
            })
            .finally(() => making.current.delete(source.key))
          return true
        },
        COMMAND_PRIORITY_EDITOR
      ),
    [editor]
  )

  return null
}
