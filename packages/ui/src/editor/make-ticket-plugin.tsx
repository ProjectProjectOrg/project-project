import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { TicketId } from "@pp/shared"
import { COMMAND_PRIORITY_EDITOR } from "lexical"
import { useEffect, useEffectEvent } from "react"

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

  useEffect(
    () =>
      editor.registerCommand(
        MAKE_TICKET_COMMAND,
        () => {
          const source = editor.read($ticketSource)
          if (source === null) return false
          void createTicket(source.title).then((ticketId) => {
            if (ticketId !== null)
              editor.update(() => $attachTicket(source.key, ticketId))
          })
          return true
        },
        COMMAND_PRIORITY_EDITOR
      ),
    [editor]
  )

  return null
}
