import { useAtomSet } from "@effect/atom-react"
import type { InboxEntry, InboxEntryId } from "@pp/shared"
import { useItemListKeyboard } from "@pp/ui/item-list"
import { useHotkey } from "@tanstack/react-hotkeys"
import * as DateTime from "effect/DateTime"

import {
  actedInboxEntry,
  deleteInboxEntry,
  readAllInboxEntries,
  readInboxEntry,
  unreadInboxEntry,
  type InboxRequest
} from "@/features/inbox/atoms/inbox"
import { stepEntry, type ShownEntry } from "@/features/inbox/lib/visit"
import { appHotkeys } from "@/lib/appHotkeys"

export function InboxEntryKeys({
  req,
  shown,
  selected,
  select
}: Readonly<{
  req: InboxRequest
  shown: ReadonlyArray<ShownEntry>
  selected: InboxEntry | null
  select: (entry: InboxEntry | null) => void
}>) {
  const keyboard = useItemListKeyboard()
  const go = (entry: InboxEntry | null) => {
    keyboard.ignoreHoverUntilMouseMoves()
    if (entry === null || !keyboard.focus(entry.id)) select(entry)
  }
  const key = { req, id: selected?.id ?? ("" as InboxEntryId) }
  const read = useAtomSet(readInboxEntry(key))
  const unread = useAtomSet(unreadInboxEntry(key))
  const remove = useAtomSet(deleteInboxEntry(key))
  const readAll = useAtomSet(readAllInboxEntries(req))
  const act = useAtomSet(actedInboxEntry(req))
  const id = selected?.id ?? null
  useHotkey(appHotkeys["inbox.next"], () => go(stepEntry(shown, id, 1)))
  useHotkey(appHotkeys["inbox.previous"], () => go(stepEntry(shown, id, -1)))
  useHotkey(appHotkeys["inbox.toggle-read"], () => {
    if (selected === null) return
    act(selected.id)
    if (selected.state === "unread") read({ revision: selected.revision })
    else unread({ prediction: selected })
  })
  useHotkey(appHotkeys["inbox.delete"], () => {
    if (selected === null) return
    const next = stepEntry(shown, selected.id, 1)
    act(selected.id)
    remove({
      payload: { revision: selected.revision },
      prediction: selected
    })
    go(next?.id === selected.id ? stepEntry(shown, selected.id, -1) : next)
  })
  useHotkey(appHotkeys["inbox.mark-all-read"], () =>
    readAll({ upTo: DateTime.toDate(DateTime.nowUnsafe()) })
  )
  return null
}
