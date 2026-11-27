import type { TicketId } from "@pp/shared"
import { ItemList, useItemListKeyboard } from "@pp/ui/item-list"
import { useHotkey } from "@tanstack/react-hotkeys"
import { useLayoutEffect, useRef, type ReactNode } from "react"

import { useReturnToTicket } from "@/features/tickets/hooks/useReturnToTicket"
import { appHotkeys } from "@/lib/appHotkeys"

const MANUAL = { preventDefault: false, stopPropagation: false } as const

function TicketListHotkeys() {
  const { step } = useItemListKeyboard()
  useHotkey(
    appHotkeys["tickets.focus-next"],
    (event) => step(event, 1, false),
    MANUAL
  )
  useHotkey(
    appHotkeys["tickets.focus-previous"],
    (event) => step(event, -1, false),
    MANUAL
  )
  return null
}

// j/k and the arrows through a ticket list, wherever its tickets come from.
export function TicketListKeyboard({
  onSectionsChange,
  children
}: Readonly<{ onSectionsChange?: () => void; children: ReactNode }>) {
  return (
    <ItemList.Keyboard scope="ticket-list" onSectionsChange={onSectionsChange}>
      <TicketListHotkeys />
      {children}
    </ItemList.Keyboard>
  )
}

function ReturnToTicket({
  attempt
}: Readonly<{ attempt: { current: () => void } }>) {
  const { focus } = useItemListKeyboard()
  const returnToTicket = useReturnToTicket((ticketId: TicketId) =>
    focus(ticketId)
  )
  useLayoutEffect(() => {
    attempt.current = returnToTicket
  })
  return null
}

// A project's list, which also brings focus back to the ticket you opened
// from it once that row is shown again.
export function ListKeyboardProvider({
  children
}: Readonly<{ children: ReactNode }>) {
  const attempt = useRef(() => {})
  return (
    <TicketListKeyboard onSectionsChange={() => attempt.current()}>
      <ReturnToTicket attempt={attempt} />
      {children}
    </TicketListKeyboard>
  )
}
