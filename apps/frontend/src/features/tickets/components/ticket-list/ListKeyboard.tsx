import type { TicketId } from "@pp/shared"
import { ItemList, useItemListKeyboard } from "@pp/ui/item-list"
import { useHotkey } from "@tanstack/react-hotkeys"
import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react"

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

function ReturnToTicket({ ref }: Readonly<{ ref: Ref<() => void> }>) {
  const { focus } = useItemListKeyboard()
  const returnToTicket = useReturnToTicket((ticketId: TicketId) =>
    focus(ticketId)
  )
  useImperativeHandle(ref, () => returnToTicket, [returnToTicket])
  return null
}

export function ListKeyboardProvider({
  children
}: Readonly<{ children: ReactNode }>) {
  const attempt = useRef<() => void>(null)
  return (
    <TicketListKeyboard onSectionsChange={() => attempt.current?.()}>
      <ReturnToTicket ref={attempt} />
      {children}
    </TicketListKeyboard>
  )
}
