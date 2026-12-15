import type { GroupId, TicketStatus } from "@pp/shared"
import { useCallback, useMemo, useRef, useState } from "react"

import type { QuickCreateInput } from "@/features/tickets/lib/ticketRows"

import type { BoardTicketCreate } from "../components/BoardTicketDraft"

export type BoardDraft = Readonly<{
  status: TicketStatus
  index: number
  key: string
  title?: string
  error?: string
}>

export type BoardDraftActions = Readonly<{
  start: (
    status: TicketStatus,
    index: number,
    title?: string,
    error?: string
  ) => void
  advance: (key: string | undefined) => void
  close: (key: string | undefined) => void
}>

export type ColumnCreateOptions = Readonly<{
  submit: BoardTicketCreate
  insertable: boolean
  sprint?: GroupId
  showsInPlace: (input: QuickCreateInput) => boolean
}>

export type ColumnCreate = ColumnCreateOptions &
  Readonly<{
    draft: BoardDraft | null
    open: (index: number) => void
    reopen: (index: number, title: string, error: string) => void
    advance: () => void
    close: () => void
  }>

export function columnCreateFor(
  status: TicketStatus,
  draft: BoardDraft | null,
  actions: BoardDraftActions,
  options: ColumnCreateOptions
) {
  const current = draft?.status === status ? draft : null
  return {
    ...options,
    draft: current,
    open: (index) => actions.start(status, index),
    reopen: (index, title, error) => actions.start(status, index, title, error),
    advance: () => actions.advance(current?.key),
    close: () => actions.close(current?.key)
  } satisfies ColumnCreate
}

export function useBoardDraft() {
  const [draft, setDraft] = useState<BoardDraft | null>(null)
  const opened = useRef(0)
  const start = useCallback(
    (status: TicketStatus, index: number, title?: string, error?: string) => {
      opened.current += 1
      setDraft({ status, index, key: `draft-${opened.current}`, title, error })
    },
    []
  )
  const advance = useCallback((key: string | undefined) => {
    setDraft((latest) =>
      latest?.key === key && latest
        ? { ...latest, index: latest.index + 1 }
        : latest
    )
  }, [])
  const close = useCallback((key: string | undefined) => {
    setDraft((latest) => (latest?.key === key ? null : latest))
  }, [])
  const actions = useMemo(
    () => ({ start, advance, close }),
    [start, advance, close]
  )
  const forColumn = (status: TicketStatus, options: ColumnCreateOptions) =>
    columnCreateFor(status, draft, actions, options)
  return { draft, actions, forColumn }
}
