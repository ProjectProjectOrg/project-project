import { HotkeysProvider, useHotkey } from "@tanstack/react-hotkeys"
import {
  createContext,
  memo,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from "react"

import { useKeyboardMode } from "../hooks/useKeyboardMode"
import { useVisibleRows } from "../hooks/useVisibleRows"
import { stepItem } from "../lib/listKeyboard"
import { cn } from "../lib/utils"
import { listGridClassName, listRowHeight } from "./list-row"

/*
 * The parts every ticket list shares, whatever its data: rows that only
 * mount what's in view, a page that loads the next page as you near the end,
 * a toolbar that stays pinned while the list scrolls under it, and a floor
 * that keeps the page from jumping when a row leaves. Rows are ListRows in
 * listGridClassName's grid; ListHoverScope around the list adds the gliding
 * hover. The list lives in a scroll root marked [data-scroll-root] whose
 * content is marked [data-scroll-content].
 */

const ROW_GAP = 4
const ROW_STRIDE = listRowHeight + ROW_GAP

type KeyboardSection = Readonly<{
  keys: ReadonlyArray<string>
  reveal: (key: string) => void
}>

type KeyboardContextValue = Readonly<{
  register: (element: HTMLElement, section: KeyboardSection) => () => void
  // Moves focus one row up or down, across sections. From a key the caller
  // binds (j/k); `arrow` steps only while a row is focused.
  step: (event: KeyboardEvent, to: 1 | -1, arrow: boolean) => void
  // Focuses the row with this key if one is shown; false when it isn't.
  focus: (key: string) => boolean
  // While the keyboard moves focus, the row under a still pointer shouldn't
  // light up; the pointer's next movement hands hover back.
  ignoreHoverUntilMouseMoves: () => void
}>

const KeyboardContext = createContext<KeyboardContextValue | null>(null)

const rowKeyOf = (element: Element | null) =>
  element?.closest<HTMLElement>("[data-item-key]")?.dataset.itemKey ?? null

const shownSections = (sections: Map<HTMLElement, KeyboardSection>) =>
  [...sections]
    .filter(([element]) => element.isConnected && !element.closest("[inert]"))
    .toSorted(([a], [b]) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    )
    .map(([, section]) => section)

/*
 * Moves focus through every Rows inside it, in page order, as one list:
 * ArrowUp and ArrowDown while a row is focused, and whatever keys the caller
 * binds to `step` from useItemListKeyboard. `scope` is the hotkey scope the
 * arrows listen in.
 */
function Keyboard({
  scope,
  onSectionsChange,
  children
}: Readonly<{
  scope: string
  // Runs whenever a Rows joins or changes, for focusing a row that only just
  // arrived (the one you came back from).
  onSectionsChange?: () => void
  children: ReactNode
}>) {
  const sectionsChanged = useRef(onSectionsChange)
  useLayoutEffect(() => {
    sectionsChanged.current = onSectionsChange
  })
  const root = useRef<HTMLDivElement>(null)
  const sections = useRef(new Map<HTMLElement, KeyboardSection>())
  const last = useRef<string | null>(null)
  const startKeyboardMode = useKeyboardMode(root, (event, wasNavigating) => {
    const element = root.current
    if (!element) return
    const focused = document.activeElement
    if (
      wasNavigating &&
      focused instanceof HTMLElement &&
      focused.matches("[data-item-link]") &&
      element.contains(focused)
    )
      focused.blur()
    if (!(event.target instanceof Element) || !element.contains(event.target))
      return
    const hovered = rowKeyOf(event.target)
    if (hovered !== null) last.current = hovered
  })
  const [context] = useState(() => {
    const focus = (key: string) => {
      const section = shownSections(sections.current).find(({ keys }) =>
        keys.includes(key)
      )
      section?.reveal(key)
      return section !== undefined
    }
    return {
      focus,
      ignoreHoverUntilMouseMoves: startKeyboardMode,
      register: (element: HTMLElement, section: KeyboardSection) => {
        sections.current.set(element, section)
        sectionsChanged.current?.()
        return () => {
          if (sections.current.get(element) === section)
            sections.current.delete(element)
        }
      },
      step: (event: KeyboardEvent, to: 1 | -1, arrow: boolean) => {
        const target = event.target
        const focused =
          target instanceof Element && root.current?.contains(target)
            ? rowKeyOf(target)
            : null
        if (arrow && focused === null && target !== document.body) return
        const next = stepItem(
          shownSections(sections.current).map(({ keys }) => keys),
          focused ?? last.current,
          to
        )
        if (next === null) return
        event.preventDefault()
        startKeyboardMode()
        focus(next)
      }
    } satisfies KeyboardContextValue
  })
  const manual = { preventDefault: false, stopPropagation: false } as const
  useHotkey("ArrowDown", (event) => context.step(event, 1, true), {
    ...manual,
    scope
  })
  useHotkey("ArrowUp", (event) => context.step(event, -1, true), {
    ...manual,
    scope
  })
  useEffect(() => {
    const element = root.current
    const onFocusIn = (event: FocusEvent) => {
      const key = rowKeyOf(
        event.target instanceof Element ? event.target : null
      )
      if (key !== null) last.current = key
    }
    element?.addEventListener("focusin", onFocusIn)
    return () => element?.removeEventListener("focusin", onFocusIn)
  }, [])
  return (
    <HotkeysProvider scope={scope}>
      <KeyboardContext value={context}>
        <div ref={root} className="contents">
          {children}
        </div>
      </KeyboardContext>
    </HotkeysProvider>
  )
}

// The keyboard around this list, for binding keys to `step`, focusing a row
// by key (returning to the one you came from) and quieting hover. Outside a
// Keyboard, it does nothing.
export function useItemListKeyboard() {
  return use(KeyboardContext) ?? NO_KEYBOARD
}

const NO_KEYBOARD: KeyboardContextValue = {
  register: () => () => {},
  step: () => {},
  focus: () => false,
  ignoreHoverUntilMouseMoves: () => {}
}

function Rows({
  rowKeys,
  navigable,
  scrollTo = null,
  total = 0,
  footer = null,
  children
}: Readonly<{
  rowKeys: ReadonlyArray<string>
  // Rows the keyboard steps through; all of them unless this says no (a
  // ticket still being created, say).
  navigable?: (index: number) => boolean
  total?: number
  footer?: ReactNode
  // Brings a row into view without moving focus (a ticket just created
  // from a field that keeps it).
  scrollTo?: Readonly<{ index: number }> | null
  children: (index: number) => ReactNode
}>) {
  const listRef = useRef<HTMLDivElement>(null)
  const [reveal, setReveal] = useState<Readonly<{ index: number }> | null>(null)
  const keyboard = use(KeyboardContext)
  const keys = rowKeys.filter(
    (_, index) => navigable === undefined || navigable(index)
  )
  const keysSignature = keys.join("\n")
  const latestKeys = useRef(rowKeys)
  useLayoutEffect(() => {
    latestKeys.current = rowKeys
  })
  useLayoutEffect(() => {
    const element = listRef.current
    if (keyboard === null || element === null) return undefined
    return keyboard.register(element, {
      keys: keysSignature === "" ? [] : keysSignature.split("\n"),
      reveal: (key) => setReveal({ index: latestKeys.current.indexOf(key) })
    })
  }, [keyboard, keysSignature])
  const count = rowKeys.length
  const range = useVisibleRows(listRef, count, ROW_STRIDE)
  const [focusedIndex, setFocusedIndex] = useState(-1)
  const revealed = useRef<Readonly<{ index: number }> | null>(null)
  const revealIndex = reveal?.index ?? -1
  const scrolled = useRef<Readonly<{ index: number }> | null>(null)
  const scrollIndex = scrollTo?.index ?? -1

  useLayoutEffect(() => {
    if (reveal === null || reveal === revealed.current) return
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(
      `:scope > ul > li[aria-posinset="${reveal.index + 1}"]`
    )
    const link = row?.querySelector<HTMLElement>("[data-item-link]")
    if (!list || !row || !link) return
    revealed.current = reveal
    link.focus({ preventScroll: true })
    bringIntoView(list, row, reveal.index, "nearest")
  })

  useLayoutEffect(() => {
    if (scrollTo === null || scrollTo === scrolled.current) return
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(
      `:scope > ul > li[aria-posinset="${scrollTo.index + 1}"]`
    )
    if (!list || !row) return
    scrolled.current = scrollTo
    bringIntoView(list, row, scrollTo.index, "created")
  })

  const pinned = [focusedIndex, revealIndex, scrollIndex]
  const indexes = new Set<number>()
  for (let i = range.start; i < Math.min(range.end, count); i++) indexes.add(i)
  for (const i of pinned) {
    if (i >= 0 && i < count) indexes.add(i)
  }
  const rows = [...indexes].toSorted((a, b) => a - b)
  const first = Math.min(range.start, count)
  const length = Math.min(range.end, count) - first
  const reserved = total > count
  return (
    <>
      <div
        ref={listRef}
        data-virtual-rows
        data-loaded-rows={count}
        data-mounted-rows={rows.length}
        style={{
          height: Math.max(0, Math.max(count, total) * ROW_STRIDE - ROW_GAP),
          overflow: "clip",
          position: "relative"
        }}
      >
        <div aria-hidden style={{ height: first * ROW_STRIDE }} />
        <ul
          className={listGridClassName}
          style={{
            gridTemplateRows: rows.length > length ? "0px" : undefined,
            gridAutoRows: ROW_STRIDE,
            rowGap: 0,
            alignContent: "start"
          }}
        >
          {rows.map((index) => (
            <RowSlot
              key={rowKeys[index]}
              rowKey={rowKeys[index]}
              index={index}
              count={count}
              pinnedOffset={
                index < first || index >= first + length
                  ? (index - first) * ROW_STRIDE
                  : undefined
              }
              onFocus={setFocusedIndex}
              render={children}
            />
          ))}
        </ul>
        {reserved && (
          <div
            className="absolute inset-x-0 grid"
            style={{ top: count * ROW_STRIDE, bottom: 0 }}
          >
            {footer}
          </div>
        )}
      </div>
      {!reserved && footer}
    </>
  )
}

// The part of the scroll area rows can be read in: below the pinned toolbar
// and the section header pinned under it.
const visibleBand = (root: HTMLElement, row: HTMLElement) => {
  const rootRect = root.getBoundingClientRect()
  const pinned =
    Number.parseFloat(
      getComputedStyle(row).getPropertyValue("--list-sticky-top")
    ) || 0
  return {
    top: rootRect.top + pinned + listRowHeight + ROW_GAP,
    bottom: rootRect.bottom
  }
}

const bringIntoView = (
  list: HTMLElement,
  row: HTMLElement,
  index: number,
  placement: "nearest" | "created"
) => {
  const root = list.closest<HTMLElement>("[data-scroll-root]")
  if (!root) return
  const band = visibleBand(root, row)
  const top = list.getBoundingClientRect().top + index * ROW_STRIDE
  if (top >= band.top && top + listRowHeight <= band.bottom) return
  const target =
    placement === "created"
      ? band.top + (band.bottom - band.top) / 3
      : top < band.top
        ? band.top
        : band.bottom - listRowHeight
  root.scrollTop += top - target
}

// The list re-renders on its own when its position or the viewport moves;
// rows whose data didn't change skip that render.
const RowSlot = memo(function RowSlot({
  rowKey,
  index,
  pinnedOffset,
  count,
  onFocus,
  render
}: Readonly<{
  rowKey: string
  index: number
  pinnedOffset: number | undefined
  count: number
  onFocus: (index: number) => void
  render: (index: number) => ReactNode
}>) {
  return (
    <li
      className="col-span-full grid grid-cols-subgrid"
      style={{
        height: listRowHeight,
        gridRow: pinnedOffset === undefined ? undefined : 1,
        position: "relative",
        transform:
          pinnedOffset === undefined
            ? undefined
            : `translateY(${pinnedOffset}px)`,
        scrollMarginTop: `calc(var(--list-sticky-top, 0px) + ${listRowHeight + ROW_GAP}px)`
      }}
      data-item-key={rowKey}
      aria-posinset={index + 1}
      aria-setsize={count}
      onFocusCapture={() => onFocus(index)}
    >
      {render(index)}
    </li>
  )
})

function AutoLoad({
  cursor,
  enabled,
  loadMore,
  aheadRows,
  rootSelector = "[data-scroll-root]",
  children
}: Readonly<{
  cursor: string | null
  enabled: boolean
  loadMore: () => void
  // How many rows before the end the next page starts loading.
  aheadRows: number
  rootSelector?: string
  children: ReactNode
}>) {
  const sentinel = useRef<HTMLDivElement>(null)
  const requestedCursor = useRef<string | null>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element || !enabled || cursor === null) return undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || requestedCursor.current === cursor) return
        requestedCursor.current = cursor
        loadMore()
      },
      {
        root: element.closest(rootSelector),
        rootMargin: `0px 0px ${aheadRows * ROW_STRIDE}px 0px`
      }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [cursor, enabled, loadMore, aheadRows, rootSelector])
  return (
    <div ref={sentinel} className="flex justify-center py-2">
      {children}
    </div>
  )
}

function Toolbar({
  className,
  children
}: Readonly<{ className?: string; children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const bar = ref.current
    const scope = bar?.parentElement
    const root = bar?.closest<HTMLElement>("[data-scroll-root]")
    if (!bar || !scope || !root) return undefined
    let frame = 0
    let written = bar.offsetHeight
    let seen = written
    let overridden = false
    scope.style.setProperty("--list-sticky-top", `${written}px`)
    const headers = () =>
      scope.querySelectorAll<HTMLElement>("[data-slot=list-section-header]")
    const update = () => {
      frame = 0
      const height = bar.offsetHeight
      // The variable restyles the whole list, so while the bar resizes only the headers follow it.
      if (height !== seen) {
        seen = height
        overridden = true
        for (const header of headers())
          header.style.setProperty("--list-sticky-top", `${height}px`)
        schedule()
        return
      }
      if (height !== written) {
        written = height
        scope.style.setProperty("--list-sticky-top", `${height}px`)
      }
      if (overridden) {
        overridden = false
        for (const header of headers())
          header.style.removeProperty("--list-sticky-top")
      }
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update)
    }
    update()
    const observer = new ResizeObserver(schedule)
    observer.observe(bar)
    const content = root.querySelector("[data-scroll-content]")
    if (content) observer.observe(content)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scope.style.removeProperty("--list-sticky-top")
    }
  }, [])
  return (
    <div
      ref={ref}
      className={cn(
        "sticky top-0 z-20 -mx-6 -mt-3 -mb-3 flex flex-col gap-3 surface-page px-6 py-3",
        className
      )}
    >
      {children}
    </div>
  )
}

// Scrolled to the bottom, a list that loses a row (deleted, archived, moved
// out of the view) would pull the page down by that row: the browser clamps
// the scroll to the shorter page. The floor holds the page's old extent with
// an invisible marker in the scroll root, so the rows below slide up into
// the space instead, and gives the space back as you scroll up. It only
// holds while some of the content stays in view, so a filter that empties
// the list doesn't leave you facing a blank page.
function ScrollFloor() {
  const marker = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const root = marker.current?.closest<HTMLElement>("[data-scroll-root]")
    const content = root?.querySelector<HTMLElement>("[data-scroll-content]")
    if (!root || !content) return undefined
    const floor = document.createElement("div")
    floor.setAttribute("aria-hidden", "")
    floor.style.cssText =
      "position:absolute;left:0;width:1px;height:1px;visibility:hidden;pointer-events:none"
    root.append(floor)
    const followScroll = () => {
      floor.style.top = `${Math.max(0, root.scrollTop + root.clientHeight - 1)}px`
    }
    let frame: number | undefined
    const onScroll = () => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        followScroll()
      })
    }
    const onResize = () => {
      if (root.scrollTop >= content.offsetTop + content.offsetHeight) {
        floor.style.top = "0px"
      }
      followScroll()
    }
    followScroll()
    const resizes = new ResizeObserver(onResize)
    resizes.observe(content)
    resizes.observe(root)
    root.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      resizes.disconnect()
      root.removeEventListener("scroll", onScroll)
      floor.remove()
    }
  }, [])

  return <span ref={marker} hidden />
}

// The height one row takes in the list, its gap included.
export const itemListRowStride = ROW_STRIDE

export const ItemList = { Keyboard, Toolbar, Rows, AutoLoad, ScrollFloor }
