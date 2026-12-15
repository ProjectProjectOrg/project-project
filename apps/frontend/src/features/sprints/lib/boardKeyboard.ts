import { ownsKeystrokes } from "@pp/ui/lib/keyboard"

const letterArrows = new Map([
  ["h", "ArrowLeft"],
  ["j", "ArrowDown"],
  ["k", "ArrowUp"],
  ["l", "ArrowRight"]
])

export const isBoardKey = (key: string) =>
  letterArrows.has(key) || key.startsWith("Arrow")

const navigationKey = (event: KeyboardEvent) => {
  const arrow = letterArrows.get(event.key)
  if (arrow === undefined) return event.key
  return event.shiftKey || ownsKeystrokes(event.target) ? null : arrow
}

export type BoardKeyboardColumn = Readonly<{
  ticketIds: ReadonlyArray<string>
  reveal: (index: number) => void
}>

type Position = Readonly<{
  status: string
  ticketId: string | null
}>

const focusableSelector =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'

const focusables = (board: HTMLElement) =>
  Array.from(board.querySelectorAll<HTMLElement>(focusableSelector))

const observedChanges: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["tabindex", "disabled", "inert", "hidden"]
}

const cardSelector = "[data-board-card]"
const primarySelector = "[data-board-card] > [data-item-link]"

const available = (element: HTMLElement) =>
  !element.closest('[inert], [hidden], [aria-hidden="true"]') &&
  !element.matches(":disabled")

const columnElements = (board: HTMLElement) =>
  Array.from(board.querySelectorAll<HTMLElement>("[data-board-column]"))

const statusesOf = (board: HTMLElement) =>
  columnElements(board).flatMap((element) => element.dataset.boardColumn ?? [])

const escapeAttr = (value: string) =>
  globalThis.CSS?.escape
    ? globalThis.CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&")

const columnElement = (board: HTMLElement, status: string) =>
  board.querySelector<HTMLElement>(
    `[data-board-column="${escapeAttr(status)}"]`
  )

const primary = (board: HTMLElement, position: Position) => {
  const column = columnElement(board, position.status)
  if (!column) return null
  if (position.ticketId === null) {
    return column.querySelector<HTMLElement>(
      "button[data-column-header], [data-column-header] button"
    )
  }
  return column.querySelector<HTMLElement>(
    `[data-board-card="${escapeAttr(position.ticketId)}"] > [data-item-link]`
  )
}

const positionOf = (element: HTMLElement) => {
  const column = element.closest<HTMLElement>("[data-board-column]")
  const status = column?.dataset.boardColumn
  if (status === undefined) return null
  return {
    status,
    ticketId:
      element.closest<HTMLElement>(cardSelector)?.dataset.boardCard ?? null
  }
}

function nextPosition(
  board: HTMLElement,
  columns: ReadonlyMap<string, BoardKeyboardColumn>,
  letterOrArrow: string,
  position: Position
) {
  const key = letterArrows.get(letterOrArrow) ?? letterOrArrow
  const statuses = statusesOf(board)
  const columnIndex = statuses.indexOf(position.status)
  const ticketIds = columns.get(position.status)?.ticketIds ?? []
  const index =
    position.ticketId === null ? -1 : ticketIds.indexOf(position.ticketId)
  let next: Position | null = null
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const status = statuses[columnIndex + (key === "ArrowRight" ? 1 : -1)]
    if (status !== undefined) {
      const otherIds = columns.get(status)?.ticketIds ?? []
      next = {
        status,
        ticketId:
          index < 0
            ? null
            : (otherIds[Math.min(index, otherIds.length - 1)] ?? null)
      }
    }
  } else if (key === "ArrowUp" && index >= 0) {
    next = { status: position.status, ticketId: ticketIds[index - 1] ?? null }
  } else if (key === "ArrowDown" && index + 1 < ticketIds.length) {
    next = { status: position.status, ticketId: ticketIds[index + 1] ?? null }
  } else if (key === "Home") {
    next = { status: position.status, ticketId: ticketIds[0] ?? null }
  } else if (key === "End") {
    next = { status: position.status, ticketId: ticketIds.at(-1) ?? null }
  } else if (!key.startsWith("Arrow")) {
    return undefined
  }
  return next
}

const firstPosition = (board: HTMLElement) => {
  const column = board.querySelector<HTMLElement>("[data-board-column]")
  const status = column?.dataset.boardColumn
  if (!column || status === undefined) return null
  const candidate = column.querySelector<HTMLElement>(primarySelector)
  const firstCard =
    candidate && available(candidate)
      ? candidate
      : Array.from(column.querySelectorAll<HTMLElement>(primarySelector)).find(
          available
        )
  return {
    status,
    ticketId: firstCard?.parentElement?.dataset.boardCard ?? null
  }
}

export const ticketPosition = (
  columns: ReadonlyMap<string, BoardKeyboardColumn>,
  ticketId: string
) => {
  const status = [...columns].find(([, column]) =>
    column.ticketIds.includes(ticketId)
  )?.[0]
  return status === undefined ? null : { status, ticketId }
}

const syncSubtreeTabIndex = (
  node: HTMLElement,
  apply: (element: HTMLElement) => void
) => {
  if (node.matches(focusableSelector)) apply(node)
  for (const element of node.querySelectorAll<HTMLElement>(focusableSelector))
    apply(element)
}

const dropSubtreeTabIndex = (
  node: HTMLElement,
  originalTabIndexes: Map<HTMLElement, string | null>
) => {
  originalTabIndexes.delete(node)
  if (node.childElementCount === 0) return
  for (const element of node.querySelectorAll<HTMLElement>(focusableSelector))
    originalTabIndexes.delete(element)
}

const hasVisibilityMutation = (records: ReadonlyArray<MutationRecord>) =>
  records.some(
    (record) =>
      record.type === "attributes" &&
      (record.attributeName === "inert" || record.attributeName === "hidden")
  )

export function createBoardKeyboardNavigation(
  board: HTMLElement,
  columns: ReadonlyMap<string, BoardKeyboardColumn>
) {
  const originalTabIndexes = new Map<HTMLElement, string | null>()
  let active: Position | null = null
  let controls: HTMLElement | null = null
  let pendingFocus = false
  let disposed = false
  let hadFocus = false
  let visited = false

  const ids = (status: string) => columns.get(status)?.ticketIds ?? []

  const reconcile = () => {
    if (!visited || active === null || !columnElement(board, active.status)) {
      active = firstPosition(board)
    } else if (
      active.ticketId !== null &&
      !ids(active.status).includes(active.ticketId)
    ) {
      active = { status: active.status, ticketId: null }
      controls = null
    }
    if (active && !hadFocus && !pendingFocus && !primary(board, active)) {
      const mounted = columnElement(
        board,
        active.status
      )?.querySelector<HTMLElement>(primarySelector)
      active = {
        status: active.status,
        ticketId: mounted?.parentElement?.dataset.boardCard ?? null
      }
    }
  }

  const isControl = (element: HTMLElement, entry: HTMLElement | null) =>
    controls !== null &&
    controls.contains(element) &&
    element !== entry &&
    originalTabIndexes.get(element) !== "-1" &&
    !element.matches('[data-slot="scroll-area-viewport"]') &&
    (!controls.matches("[data-board-column]") || !element.closest(cardSelector))

  let currentEntry: HTMLElement | null = null

  const applyTabIndex = (element: HTMLElement, entry: HTMLElement | null) => {
    if (!originalTabIndexes.has(element)) {
      originalTabIndexes.set(element, element.getAttribute("tabindex"))
    }
    const enabled =
      (controls === null ? element === entry : isControl(element, entry)) &&
      available(element)
    const next = enabled ? "0" : "-1"
    if (element.getAttribute("tabindex") !== next)
      element.setAttribute("tabindex", next)
  }

  const sync = () => {
    if (disposed) return
    reconcile()
    const entry = active === null ? null : primary(board, active)
    currentEntry = entry
    for (const element of focusables(board)) applyTabIndex(element, entry)
    for (const element of originalTabIndexes.keys()) {
      if (!element.isConnected || !board.contains(element))
        originalTabIndexes.delete(element)
    }
    observer.takeRecords()
    if (pendingFocus && entry && available(entry)) {
      pendingFocus = false
      entry.focus({ preventScroll: true })
      entry.scrollIntoView({ block: "nearest", inline: "nearest" })
    } else if (
      hadFocus &&
      !board.contains(document.activeElement) &&
      document.activeElement === document.body &&
      entry
    ) {
      entry.focus({ preventScroll: true })
    }
  }

  const onMutations = (records: ReadonlyArray<MutationRecord>) => {
    if (disposed) return
    if (
      pendingFocus ||
      hadFocus ||
      controls !== null ||
      hasVisibilityMutation(records)
    ) {
      sync()
      return
    }
    if (currentEntry === null || !currentEntry.isConnected) {
      reconcile()
      currentEntry = active === null ? null : primary(board, active)
      if (currentEntry !== null) applyTabIndex(currentEntry, currentEntry)
    }
    const entry = currentEntry
    const apply = (element: HTMLElement) => applyTabIndex(element, entry)
    for (const record of records) {
      if (
        record.type === "attributes" &&
        record.target instanceof HTMLElement &&
        record.target.matches(focusableSelector)
      ) {
        apply(record.target)
        continue
      }
      if (record.type !== "childList") continue
      for (const node of record.removedNodes) {
        if (node instanceof HTMLElement && !board.contains(node))
          dropSubtreeTabIndex(node, originalTabIndexes)
      }
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement) syncSubtreeTabIndex(node, apply)
      }
    }
    observer.takeRecords()
  }

  const focusPosition = (position: Position, moveFocus = true) => {
    active = position
    visited = true
    controls = null
    pendingFocus = moveFocus
    const index =
      position.ticketId === null
        ? -1
        : ids(position.status).indexOf(position.ticketId)
    if (index >= 0 && moveFocus) columns.get(position.status)?.reveal(index)
    sync()
  }

  const onFocus = (event: FocusEvent) => {
    if (!(event.target instanceof HTMLElement)) return
    const position = positionOf(event.target)
    if (!position) return
    active = position
    hadFocus = true
    visited = true
    pendingFocus = false
    const entry = primary(board, position)
    controls =
      event.target === entry
        ? null
        : (event.target.closest<HTMLElement>(cardSelector) ??
          columnElement(board, position.status) ??
          null)
    sync()
  }

  const onBlur = (event: FocusEvent) => {
    if (
      event.relatedTarget instanceof Node &&
      board.contains(event.relatedTarget)
    )
      return
    hadFocus =
      event.relatedTarget === null && document.activeElement === document.body
    if (event.relatedTarget !== null) {
      controls = null
      pendingFocus = false
      sync()
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (!(event.target instanceof HTMLElement) || !board.contains(event.target))
      return
    const key = navigationKey(event)
    if (key === null) return
    const position = positionOf(event.target)
    if (!position) return
    if (event.key === "Escape" && controls !== null) {
      event.preventDefault()
      event.stopPropagation()
      focusPosition(position)
      return
    }
    if (controls !== null) return
    if (event.key === "F2") {
      const container =
        event.target.closest<HTMLElement>(cardSelector) ??
        columnElement(board, position.status)
      if (!container) return
      const entry = primary(board, position)
      controls = container
      const first = Array.from(
        container.querySelectorAll<HTMLElement>(focusableSelector)
      ).find((element) => isControl(element, entry) && available(element))
      if (!first) {
        controls = null
        return
      }
      event.preventDefault()
      event.stopPropagation()
      sync()
      first.focus()
      return
    }
    const next = nextPosition(board, columns, key, position)
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (next) focusPosition(next)
  }

  const observer = new MutationObserver(onMutations)
  observer.observe(board, observedChanges)
  board.addEventListener("focusin", onFocus)
  board.addEventListener("focusout", onBlur)
  sync()

  return {
    refresh: () => {
      if (
        !hadFocus &&
        !pendingFocus &&
        controls === null &&
        currentEntry !== null &&
        currentEntry.isConnected &&
        (active === null ||
          active.ticketId === null ||
          ids(active.status).includes(active.ticketId))
      )
        return
      sync()
    },
    onKeyDown,
    enter: (key: string) => {
      reconcile()
      if (!active) return
      const next = visited && nextPosition(board, columns, key, active)
      focusPosition(next || active)
    },
    focus: focusPosition,
    point: (element: HTMLElement) => {
      const position = positionOf(element)
      if (position?.ticketId != null && !board.contains(document.activeElement))
        focusPosition(position, false)
    },
    release: () => {
      const focused = document.activeElement
      if (!(focused instanceof HTMLElement) || !board.contains(focused)) return
      focused.blur()
      hadFocus = false
    },
    dispose: () => {
      disposed = true
      observer.disconnect()
      board.removeEventListener("focusin", onFocus)
      board.removeEventListener("focusout", onBlur)
      for (const [element, value] of originalTabIndexes) {
        if (value === null) element.removeAttribute("tabindex")
        else element.setAttribute("tabindex", value)
      }
    }
  }
}
