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

const ROW_GAP = 4
const ROW_STRIDE = listRowHeight + ROW_GAP

type KeyboardSection = Readonly<{
  keys: ReadonlyArray<string>
  reveal: (key: string) => void
}>

type KeyboardContextValue = Readonly<{
  register: (element: HTMLElement, section: KeyboardSection) => () => void
  step: (event: KeyboardEvent, to: 1 | -1, arrow: boolean) => void
  focus: (key: string) => boolean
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

function Keyboard({
  scope,
  start = null,
  onSectionsChange,
  children
}: Readonly<{
  scope: string
  // Where steps start before any row has been focused or hovered.
  start?: string | null
  onSectionsChange?: () => void
  children: ReactNode
}>) {
  const sectionsChanged = useRef(onSectionsChange)
  const startKey = useRef(start)
  useLayoutEffect(() => {
    sectionsChanged.current = onSectionsChange
    startKey.current = start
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
        // Arrows move from the focused row; letter keys from wherever the
        // pointer or focus was last, so a row hovered after a click wins.
        const from = arrow ? (focused ?? last.current) : last.current
        const next = stepItem(
          shownSections(sections.current).map(({ keys }) => keys),
          from ?? startKey.current,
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
  renderKeys = rowKeys,
  navigable,
  rowHeight = listRowHeight,
  scrollTo = null,
  total = 0,
  footer = null,
  children
}: Readonly<{
  rowKeys: ReadonlyArray<string>
  renderKeys?: ReadonlyArray<string>
  navigable?: (index: number) => boolean
  rowHeight?: number
  total?: number
  footer?: ReactNode
  scrollTo?: Readonly<{ index: number }> | null
  children: (index: number) => ReactNode
}>) {
  const listRef = useRef<HTMLDivElement>(null)
  const [reveal, setReveal] = useState<Readonly<{ key: string }> | null>(null)
  const keyboard = use(KeyboardContext)
  const keys = rowKeys.filter(
    (_, index) => navigable === undefined || navigable(index)
  )
  const keysSignature = keys.join("\n")
  useLayoutEffect(() => {
    const element = listRef.current
    if (keyboard === null || element === null) return undefined
    return keyboard.register(element, {
      keys: keysSignature === "" ? [] : keysSignature.split("\n"),
      reveal: (key) => setReveal({ key })
    })
  }, [keyboard, keysSignature])
  const count = rowKeys.length
  const stride = rowHeight + ROW_GAP
  const range = useVisibleRows(listRef, count, stride)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const focusedIndex = focusedKey === null ? -1 : rowKeys.indexOf(focusedKey)
  const revealed = useRef<Readonly<{ key: string }> | null>(null)
  const revealIndex = reveal === null ? -1 : rowKeys.indexOf(reveal.key)
  const scrolled = useRef<Readonly<{ index: number }> | null>(null)
  const scrollIndex = scrollTo?.index ?? -1

  useLayoutEffect(() => {
    if (reveal === null || reveal === revealed.current) return
    if (revealIndex < 0) {
      revealed.current = reveal
      return
    }
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(
      `:scope > ul > li[aria-posinset="${revealIndex + 1}"]`
    )
    const link = row?.querySelector<HTMLElement>("[data-item-link]")
    if (!list || !row || !link) return
    revealed.current = reveal
    link.focus({ preventScroll: true })
    bringIntoView(list, row, revealIndex, rowHeight, "nearest")
  })

  useLayoutEffect(() => {
    if (scrollTo === null || scrollTo === scrolled.current) return
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(
      `:scope > ul > li[aria-posinset="${scrollTo.index + 1}"]`
    )
    if (!list || !row) return
    scrolled.current = scrollTo
    bringIntoView(list, row, scrollTo.index, rowHeight, "created")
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
          height: Math.max(0, Math.max(count, total) * stride - ROW_GAP),
          overflow: "clip",
          position: "relative"
        }}
      >
        <div aria-hidden style={{ height: first * stride }} />
        <ul
          className={listGridClassName}
          style={{
            gridTemplateRows: rows.length > length ? "0px" : undefined,
            gridAutoRows: stride,
            rowGap: 0,
            alignContent: "start"
          }}
        >
          {rows.map((index) => (
            <RowSlot
              key={renderKeys[index]}
              rowKey={rowKeys[index]}
              index={index}
              count={count}
              height={rowHeight}
              pinnedOffset={
                index < first || index >= first + length
                  ? (index - first) * stride
                  : undefined
              }
              onFocus={setFocusedKey}
              render={children}
            />
          ))}
        </ul>
        {reserved && (
          <div
            className="absolute inset-x-0 grid"
            style={{ top: count * stride, bottom: 0 }}
          >
            {footer}
          </div>
        )}
      </div>
      {!reserved && footer}
    </>
  )
}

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
  height: number,
  placement: "nearest" | "created"
) => {
  const root = list.closest<HTMLElement>("[data-scroll-root]")
  if (!root) return
  const band = visibleBand(root, row)
  const top = list.getBoundingClientRect().top + index * (height + ROW_GAP)
  if (top >= band.top && top + height <= band.bottom) return
  const target =
    placement === "created"
      ? band.top + (band.bottom - band.top) / 3
      : top < band.top
        ? band.top
        : band.bottom - height
  root.scrollTop += top - target
}

const RowSlot = memo(function RowSlot({
  rowKey,
  index,
  pinnedOffset,
  count,
  height,
  onFocus,
  render
}: Readonly<{
  rowKey: string
  index: number
  pinnedOffset: number | undefined
  count: number
  height: number
  onFocus: (key: string) => void
  render: (index: number) => ReactNode
}>) {
  return (
    <li
      className="col-span-full grid grid-cols-subgrid"
      style={{
        height,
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
      onFocusCapture={() => onFocus(rowKey)}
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
  aheadRows: number
  rootSelector?: string
  children: ReactNode
}>) {
  const sentinel = useRef<HTMLDivElement>(null)
  const requestedCursor = useRef<string | null>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element || !enabled || cursor === null) return undefined
    let active = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (
          !active ||
          !entry.isIntersecting ||
          requestedCursor.current === cursor
        )
          return
        requestedCursor.current = cursor
        loadMore()
      },
      {
        root: element.closest(rootSelector),
        rootMargin: `0px 0px ${aheadRows * ROW_STRIDE}px 0px`
      }
    )
    observer.observe(element)
    return () => {
      active = false
      observer.disconnect()
    }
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

export const itemListRowStride = ROW_STRIDE

export const ItemList = { Keyboard, Toolbar, Rows, AutoLoad, ScrollFloor }
