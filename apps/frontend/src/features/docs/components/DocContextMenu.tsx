import { DropdownMenu, PointerMenuContent } from "@pp/ui/dropdown-menu"
import {
  cloneElement,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode
} from "react"

import { useTicketContextMenu } from "@/features/tickets/components/ticket-menu/useTicketContextMenu"

type ContextTarget = Readonly<{
  "data-popup-open"?: string
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
}>

export function DocContextMenu({
  items,
  children
}: Readonly<{ items: ReactNode; children: ReactElement<ContextTarget> }>) {
  const {
    anchor,
    open,
    instant,
    openAt,
    onKeyDown,
    onOpenChange,
    suppressNativeMenu
  } = useTicketContextMenu()
  return (
    <>
      {cloneElement(children, {
        "data-popup-open": open ? "" : undefined,
        // Text and links marked data-native-menu keep the browser's own
        // menu (Copy, Open in new tab), editable or not.
        onContextMenu: (event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("[data-native-menu]") !== null
          )
            return
          openAt(event)
        },
        onKeyDown: (event) => {
          children.props.onKeyDown?.(event)
          onKeyDown(event)
        }
      })}
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <PointerMenuContent
          anchor={anchor ?? undefined}
          instant={instant}
          className="w-56"
          onContextMenu={suppressNativeMenu}
        >
          {items}
        </PointerMenuContent>
      </DropdownMenu>
    </>
  )
}
