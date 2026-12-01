import type { InboxEntry, InboxEntryId } from "@pp/shared"
import { useItemListKeyboard } from "@pp/ui/item-list"
import { useLayoutEffect, useRef } from "react"

import type { ShownEntry } from "@/features/inbox/lib/visit"

const showRow = (list: HTMLElement | null, id: InboxEntryId) => {
  const row = list?.querySelector(`[data-item-key="${CSS.escape(id)}"]`)
  row
    ?.querySelector<HTMLElement>("[data-item-link]")
    ?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: "nearest" })
}

// Keyboard steps select the entry, then move focus to its row and scroll it
// into view once the selection has rendered, like the ticket lists.
export function useEntryListKeyboard(
  shown: ReadonlyArray<ShownEntry>,
  selected: InboxEntryId | null,
  select: (entry: InboxEntry | null) => void
) {
  const list = useRef<HTMLDivElement>(null)
  const pending = useRef<InboxEntryId | null>(null)
  const { register } = useItemListKeyboard()
  useLayoutEffect(() => {
    const element = list.current
    if (element === null) return undefined
    return register(element, {
      keys: shown.map(({ entry }) => entry.id),
      reveal: (key) => {
        const entry = shown.find((item) => item.entry.id === key)?.entry
        if (entry === undefined) return
        if (entry.id === selected) return showRow(element, entry.id)
        pending.current = entry.id
        select(entry)
      }
    })
  }, [register, shown, selected, select])
  useLayoutEffect(() => {
    if (pending.current === null || pending.current !== selected) return
    pending.current = null
    showRow(list.current, selected)
  })
  return list
}
