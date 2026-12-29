import { useAtomSet } from "@effect/atom-react"
import { InboxEntryId, type InboxEntry } from "@pp/shared"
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

const NO_ENTRY = InboxEntryId.make("")

export function InboxEntryKeys({
  req,
  shown,
  selected,
  select,
  listShown
}: Readonly<{
  req: InboxRequest
  shown: ReadonlyArray<ShownEntry>
  selected: InboxEntry | null
  select: (entry: InboxEntry | null) => void
  listShown: boolean
}>) {
  const keyboard = useItemListKeyboard()
  const go = (entry: InboxEntry | null) => {
    keyboard.ignoreHoverUntilMouseMoves()
    if (entry === null || !keyboard.focus(entry.id)) select(entry)
  }
  const key = { req, id: selected?.id ?? NO_ENTRY }
  const read = useAtomSet(readInboxEntry(key))
  const unread = useAtomSet(unreadInboxEntry(key))
  const remove = useAtomSet(deleteInboxEntry(key))
  const readAll = useAtomSet(readAllInboxEntries(req))
  const act = useAtomSet(actedInboxEntry(req))
  const id = selected?.id ?? null
  const step = (event: KeyboardEvent, to: 1 | -1) =>
    listShown
      ? keyboard.step(event, to, false)
      : select(stepEntry(shown, id, to))
  useHotkey(appHotkeys["inbox.next"], (event) => step(event, 1))
  useHotkey(appHotkeys["inbox.previous"], (event) => step(event, -1))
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
