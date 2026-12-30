import type { Menu } from "@base-ui/react/menu"
import { createContext, use, useMemo, useRef, useState } from "react"

// What an item can do to its whole menu (root and any submenus): close it
// later, e.g. after an async action it started has finished, and hold it
// open meanwhile, so Escape, an outside click or hovering off a submenu
// can't close it under a running action. DropdownMenu and ContextMenu
// provide it from their root.
type MenuControl = Readonly<{
  close: () => void
  hold: (held: boolean) => void
  held: () => boolean
}>

type CancelableDetails = Readonly<{ cancel: () => void; reason: string }>

const MenuControlContext = createContext<MenuControl | null>(null)

export const MenuControlProvider = MenuControlContext

export const MenuPickedContext = createContext(false)

// The root's actionsRef, the control its items get, and an onOpenChange that refuses to close while held.
export function useMenuRoot<D extends CancelableDetails>(
  onOpenChange: ((open: boolean, details: D) => void) | undefined
) {
  const ref = useRef<Menu.Root.Actions | null>(null)
  // A count, not a flag: two items can be running at once, and the first
  // to finish mustn't release the other's hold.
  const holds = useRef(0)
  const control = useMemo<MenuControl>(
    () => ({
      close: () => ref.current?.close(),
      hold: (held) => {
        holds.current = Math.max(0, holds.current + (held ? 1 : -1))
      },
      held: () => holds.current > 0
    }),
    []
  )
  const [picked, setPicked] = useState(false)
  const trackPick = (open: boolean, details: D) => {
    setPicked(!open && details.reason === "item-press")
    onOpenChange?.(open, details)
  }
  return {
    ref,
    control,
    picked,
    onOpenChange: (open: boolean, details: D) =>
      openUnlessHeld(control, trackPick, open, details)
  }
}

// A submenu's onOpenChange that also stays open while its menu is held.
export function useHeldOpenChange<D extends CancelableDetails>(
  onOpenChange: ((open: boolean, details: D) => void) | undefined
) {
  const control = use(MenuControlContext)
  return control === null
    ? onOpenChange
    : (open: boolean, details: D) =>
        openUnlessHeld(control, onOpenChange, open, details)
}

const openUnlessHeld = <D extends CancelableDetails>(
  control: MenuControl,
  onOpenChange: ((open: boolean, details: D) => void) | undefined,
  open: boolean,
  details: D
) => {
  if (!open && control.held()) details.cancel()
  else onOpenChange?.(open, details)
}

// The control of the menu this item is in; does nothing outside one.
export function useMenuControl() {
  return use(MenuControlContext) ?? detached
}

const detached: MenuControl = {
  close: () => {},
  hold: () => {},
  held: () => false
}
