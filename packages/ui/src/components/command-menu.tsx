import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { useHotkey, type AppHotkey } from "@tanstack/react-hotkeys"
import {
  animate,
  motion,
  useReducedMotion,
  type AnimationPlaybackControls
} from "motion/react"
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type Dispatch,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  type SetStateAction
} from "react"

import {
  useFluidHover,
  useRegisterFluidHoverItem,
  type UseFluidHoverReturn
} from "../hooks/useFluidHover"
import type { IconComponent } from "../lib/icon"
import { rowScrollTarget, scrollViewportTo } from "../lib/scrollRowIntoView"
import type { KeyLabels } from "../lib/shortcuts"
import { spring } from "../lib/springs"
import { fieldTouchClass } from "../lib/typeScale"
import { cn } from "../lib/utils"
import {
  FluidHoverHighlight,
  type FluidHoverSource
} from "./fluid-hover-highlight"
import { Check, Minus } from "./icons"
import { KbdShortcut } from "./kbd"
import {
  destructiveItemClass,
  menuChoiceItemClass,
  menuItemClass,
  popupSurfaceClass
} from "./menu-styles"
import { PopupHotkeyScope } from "./popup-hotkey-scope"
import { ScrollArea } from "./scroll-area"
import { SegmentedTabs } from "./segmented-tabs"

export type CommandMenuItemData = Readonly<{
  value: string
  label: string
  icon?: IconComponent
  group?: string
  disabled?: boolean
}>

type CommandMenuSection = Readonly<{
  id: string
  heading: string | null
  items: ReadonlyArray<CommandMenuItemData>
  start: number
}>

const fadeSizes = new WeakMap<HTMLElement, number>()

const fadeSizeOf = (viewport: HTMLElement) => {
  const cached = fadeSizes.get(viewport)
  if (cached !== undefined) return cached
  const size =
    Number.parseFloat(
      getComputedStyle(viewport).getPropertyValue("--scroll-fade-size")
    ) || 0
  fadeSizes.set(viewport, size)
  return size
}

const commandMenuItemId = (listId: string, index: number) =>
  `${listId}-${index}`

const assignRef = <T,>(ref: Ref<T> | undefined, node: T | null) => {
  if (ref && "current" in ref) ref.current = node
  else ref?.(node)
}

const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect

const sectionRows = (items: ReadonlyArray<CommandMenuItemData>) => {
  const groups = new Map<string | null, Array<CommandMenuItemData>>()
  for (const item of items) {
    const heading = item.group ?? null
    const group = groups.get(heading)
    if (group === undefined) groups.set(heading, [item])
    else group.push(item)
  }
  let start = 0
  return [...groups].map(([heading, rows]) => {
    const section = {
      id: heading === null ? "ungrouped" : `group:${heading}`,
      heading,
      items: rows,
      start
    }
    start += rows.length
    return section
  })
}

type HighlightStore = Readonly<{
  get: () => number | null
  subscribe: (listener: () => void) => () => void
}>

type CommandMenuContextValue = Readonly<{
  sections: ReadonlyArray<CommandMenuSection>
  rows: ReadonlyArray<CommandMenuItemData>
  itemsByValue: ReadonlyMap<string, CommandMenuItemData>
  listId: string
  listRef: RefObject<HTMLDivElement | null>
  registerItem: UseFluidHoverReturn["registerItem"]
  setActiveIndex: Dispatch<SetStateAction<number | null>>
  listHandlers: UseFluidHoverReturn["handlers"]
  highlight: HighlightStore
  select: (item: CommandMenuItemData) => void
  actOn: (item: CommandMenuItemData) => boolean
  move: (to: 1 | -1, held?: boolean) => void
}>

const CommandMenuFillContext = createContext<
  (FluidHoverSource & Readonly<{ held: boolean }>) | null
>(null)

const CommandMenuContext = createContext<CommandMenuContextValue | null>(null)

function useCommandMenu() {
  const ctx = useContext(CommandMenuContext)
  if (!ctx)
    throw new Error(
      "CommandMenu compound components must be inside <CommandMenu>"
    )
  return ctx
}

const CommandMenuIndexContext = createContext<number>(0)

export type CommandMenuProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "onSelect"
> &
  Readonly<{
    items: ReadonlyArray<CommandMenuItemData>
    onSelect?: (item: CommandMenuItemData) => void
    onActOn?: (item: CommandMenuItemData) => boolean
    initialValue?: string | null
    resetKey?: string
    stretch?: boolean
    children: ReactNode
  }>

function useLatest<T>(value: T) {
  const ref = useRef(value)
  useIsoLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

function useHighlightStore(activeIndex: number | null) {
  const highlightRef = useRef<number | null>(null)
  const listenersRef = useRef(new Set<() => void>())
  const highlight = useMemo<HighlightStore>(
    () => ({
      get: () => highlightRef.current,
      subscribe: (listener) => {
        listenersRef.current.add(listener)
        return () => {
          listenersRef.current.delete(listener)
        }
      }
    }),
    []
  )
  useIsoLayoutEffect(() => {
    highlightRef.current = activeIndex
    listenersRef.current.forEach((listener) => listener())
  }, [activeIndex])
  return { highlight, highlightRef }
}

function useHeldUntilKeyUp() {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!held) return undefined
    const release = () => setHeld(false)
    window.addEventListener("keyup", release)
    window.addEventListener("blur", release)
    return () => {
      window.removeEventListener("keyup", release)
      window.removeEventListener("blur", release)
    }
  }, [held])
  return [held, setHeld] as const
}

function useScrollToRow(
  listRef: RefObject<HTMLDivElement | null>,
  reduceMotion: boolean
) {
  const scrollAnimationRef = useRef<{ stop: () => void } | null>(null)
  const scrollToRow = useCallback(
    (index: number, instant = false) => {
      const list = listRef.current
      const viewport = list?.closest<HTMLElement>(
        '[data-slot="scroll-area-viewport"]'
      )
      if (!list || !viewport) return
      const row = list.querySelector<HTMLElement>(
        `[data-fluid-hover-index="${index}"]`
      )
      if (!row) return
      const margin = fadeSizeOf(viewport)
      const target =
        index === 0
          ? 0
          : rowScrollTarget(viewport, row, { top: margin, bottom: margin })
      if (target === null) return
      const stop = scrollViewportTo(viewport, target, instant || reduceMotion)
      scrollAnimationRef.current = stop === null ? null : { stop }
    },
    [listRef, reduceMotion]
  )
  useEffect(() => () => scrollAnimationRef.current?.stop(), [])
  return scrollToRow
}

function useObservedHeight() {
  const columnRef = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  useEffect(() => {
    const el = columnRef.current
    if (!el || typeof ResizeObserver === "undefined") return undefined
    const update = () => setHeight(el.offsetHeight)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { columnRef, height }
}

function CommandMenu({
  items,
  onSelect,
  onActOn,
  initialValue = null,
  resetKey = "",
  stretch = false,
  className,
  children,
  ref,
  ...props
}: CommandMenuProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  const listId = useId()
  const listRef = useRef<HTMLDivElement | null>(null)

  const itemsByValue = useMemo(
    () => new Map(items.map((item) => [item.value, item] as const)),
    [items]
  )

  const sections = useMemo(() => sectionRows(items), [items])
  const rows = useMemo(() => sections.flatMap((s) => s.items), [sections])
  const rowsKey = rows.map((row) => row.value).join("\u0000")

  const hover = useFluidHover(listRef)
  const {
    activeIndex,
    setActiveIndex,
    registerItem,
    itemRects,
    isMeasured,
    sessionRef
  } = hover
  const { onMouseEnter, onMouseMove, onMouseLeave, onClick } = hover.handlers
  const listHandlers = useMemo(
    () => ({ onMouseEnter, onMouseMove, onMouseLeave, onClick }),
    [onMouseEnter, onMouseMove, onMouseLeave, onClick]
  )

  const { highlight, highlightRef } = useHighlightStore(activeIndex)
  const [held, setHeld] = useHeldUntilKeyUp()
  const fill = useMemo(
    () => ({ activeIndex, itemRects, isMeasured, sessionRef, held }),
    [activeIndex, itemRects, isMeasured, sessionRef, held]
  )

  const reduceMotion = useReducedMotion() ?? false
  const scrollToRow = useScrollToRow(listRef, reduceMotion)

  const rowsRef = useLatest(rows)
  const shownRowsRef = useRef<ReadonlyArray<CommandMenuItemData>>([])
  const shownResetKeyRef = useRef(resetKey)
  const movedRef = useRef(false)
  const pendingFocusRef = useRef(initialValue)
  useEffect(() => {
    const previous = shownRowsRef.current
    const sameQuery = shownResetKeyRef.current === resetKey
    shownRowsRef.current = rowsRef.current
    shownResetKeyRef.current = resetKey
    if (!sameQuery) pendingFocusRef.current = null
    const pending = pendingFocusRef.current
    const restored =
      pending === null
        ? -1
        : rowsRef.current.findIndex((row) => row.value === pending)
    if (restored !== -1) {
      pendingFocusRef.current = null
      movedRef.current = true
      setActiveIndex(restored)
      scrollToRow(restored, true)
      return
    }
    const appended =
      previous.length > 0 &&
      previous.every(
        (row, index) => rowsRef.current[index]?.value === row.value
      )
    if (sameQuery && appended) return
    const current = highlightRef.current
    const kept =
      sameQuery && movedRef.current && current !== null
        ? rowsRef.current.findIndex(
            (row) => row.value === previous[current]?.value
          )
        : -1
    if (kept !== -1) {
      setActiveIndex(kept)
      scrollToRow(kept, true)
      return
    }
    movedRef.current = false
    const first = rowsRef.current.findIndex((row) => row.disabled !== true)
    setActiveIndex(first === -1 ? null : first)
    scrollToRow(Math.max(first, 0), true)
  }, [rowsKey, resetKey, rowsRef, highlightRef, setActiveIndex, scrollToRow])

  const move = useCallback(
    (to: 1 | -1, repeat = false) => {
      const rows = rowsRef.current
      const count = rows.length
      const start = highlightRef.current ?? (to === 1 ? -1 : count)
      const next = Array.from(
        { length: count },
        (_, step) => (start + to * (step + 1) + count * 2) % count
      ).find((index) => rows[index]?.disabled !== true)
      if (next === undefined) return
      pendingFocusRef.current = null
      movedRef.current = true
      setHeld(repeat)
      setActiveIndex(next)
      scrollToRow(next, repeat)
    },
    [rowsRef, highlightRef, setHeld, setActiveIndex, scrollToRow]
  )

  const onSelectRef = useLatest(onSelect)
  const select = useCallback(
    (item: CommandMenuItemData) => {
      if (item.disabled === true) return
      onSelectRef.current?.(item)
    },
    [onSelectRef]
  )
  const onActOnRef = useLatest(onActOn)
  const actOn = useCallback(
    (item: CommandMenuItemData) =>
      item.disabled !== true && (onActOnRef.current?.(item) ?? false),
    [onActOnRef]
  )

  const ctx = useMemo<CommandMenuContextValue>(
    () => ({
      sections,
      rows,
      itemsByValue,
      listId,
      listRef,
      registerItem,
      setActiveIndex,
      listHandlers,
      highlight,
      select,
      actOn,
      move
    }),
    [
      sections,
      rows,
      itemsByValue,
      listId,
      registerItem,
      setActiveIndex,
      listHandlers,
      highlight,
      select,
      actOn,
      move
    ]
  )

  const { columnRef, height } = useObservedHeight()

  return (
    <CommandMenuContext.Provider value={ctx}>
      <CommandMenuFillContext.Provider value={fill}>
        <div
          ref={ref}
          data-slot="command-menu"
          className={cn(
            "relative max-h-[inherit] w-full overflow-hidden",
            className
          )}
          {...props}
        >
          <motion.div
            className={cn(
              "max-h-[inherit] overflow-hidden",
              stretch && "flex min-h-0 flex-1 flex-col"
            )}
            initial={false}
            animate={stretch || height === null ? {} : { height }}
            transition={reduceMotion ? { duration: 0 } : spring.moderate}
          >
            <div
              ref={columnRef}
              className={cn(
                "flex max-h-[inherit] min-h-0 flex-col",
                stretch && "flex-1"
              )}
            >
              {children}
            </div>
          </motion.div>
        </div>
      </CommandMenuFillContext.Provider>
    </CommandMenuContext.Provider>
  )
}

export type CommandMenuTab = Readonly<{
  value: string
  label: string
  icon?: IconComponent
  count?: number
}>

export type CommandMenuTabsProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "onSelect"
> &
  Readonly<{
    tabs: ReadonlyArray<CommandMenuTab>
    value: string
    onValueChange: (value: string) => void
    tabsLabel: string
  }>

function CommandMenuTabs({
  tabs,
  value,
  onValueChange,
  tabsLabel,
  className,
  ref,
  ...props
}: CommandMenuTabsProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  return (
    <div
      ref={ref}
      data-slot="command-menu-tabs"
      className={cn("flex shrink-0 items-center", "p-1.5", className)}
      {...props}
    >
      <div
        role="presentation"
        onMouseDown={(e) => e.preventDefault()}
        className="flex min-w-0 flex-1 items-center"
      >
        <SegmentedTabs
          variant="subtle"
          aria-label={tabsLabel}
          value={value}
          onValueChange={onValueChange}
          items={tabs.map((tab) => ({
            key: tab.value,
            label: tab.label,
            icon: tab.icon,
            badge: tab.count
          }))}
        />
      </div>
    </div>
  )
}

export type CommandMenuInputProps = InputHTMLAttributes<HTMLInputElement>

function CommandMenuInput({
  className,
  onKeyDown,
  ref,
  ...props
}: CommandMenuInputProps & Readonly<{ ref?: Ref<HTMLInputElement> }>) {
  const { move, select, actOn, rows, highlight, listId } = useCommandMenu()
  const index = useSyncExternalStore(
    highlight.subscribe,
    highlight.get,
    () => null
  )
  return (
    <div
      data-slot="command-menu-input"
      className="flex h-11 shrink-0 items-center px-3.5"
    >
      <input
        ref={ref}
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          index === null ? undefined : commandMenuItemId(listId, index)
        }
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (event.defaultPrevented) return
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault()
            move(event.key === "ArrowDown" ? 1 : -1, event.repeat)
            return
          }
          const current = highlight.get()
          const row = current === null ? undefined : rows[current]
          if (row === undefined) return
          if (event.key === "Tab" && !event.shiftKey && actOn(row)) {
            event.preventDefault()
            return
          }
          if (event.key !== "Enter") return
          event.preventDefault()
          select(row)
        }}
        className={cn(
          "h-full w-full min-w-0 bg-transparent outline-hidden placeholder:text-muted-foreground",
          "text-body",
          // Read-only, it describes the page instead of searching it.
          "read-only:cursor-default read-only:text-muted-foreground read-only:caret-transparent",
          fieldTouchClass,
          className
        )}
        {...props}
      />
    </div>
  )
}

export type CommandMenuListProps = HTMLAttributes<HTMLDivElement> &
  Readonly<{
    renderItem: (item: CommandMenuItemData, index: number) => ReactNode
    children?: ReactNode
    // The hairline above the list. Off when the frame draws its own under
    // the input, across a peek pane beside the list too.
    divider?: boolean
  }>

function CommandMenuList({
  className,
  children,
  renderItem,
  divider = true,
  ref,
  ...props
}: CommandMenuListProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  const { sections, rows, listId, listRef, setActiveIndex, listHandlers } =
    useCommandMenu()
  const fill = useContext(CommandMenuFillContext)
  const empty = rows.length === 0

  const lastActiveRef = useRef<number | null>(null)
  const activeIndex = fill?.activeIndex ?? null
  useIsoLayoutEffect(() => {
    if (activeIndex !== null) lastActiveRef.current = activeIndex
  }, [activeIndex])
  const handleMouseLeave = () => {
    listHandlers.onMouseLeave()
    setActiveIndex(lastActiveRef.current)
  }

  return (
    <ScrollArea
      className={cn(
        "scroll-divider flex min-h-0 flex-1 flex-col [&::after]:!hidden [&::before]:!-top-px",
        divider && "border-t border-border/60"
      )}
      viewportClassName="min-h-0 flex-1 [&>div[style]]:!flex [&>div[style]]:!min-h-full [&>div[style]]:!flex-col [&>div[style]]:!min-w-0 ![--scroll-fade-size:6px] scroll-fade"
    >
      <div
        ref={(node) => {
          listRef.current = node
          assignRef(ref, node)
        }}
        id={listId}
        role="listbox"
        tabIndex={-1}
        data-slot="command-menu-list"
        data-empty={empty || undefined}
        onMouseEnter={listHandlers.onMouseEnter}
        onMouseMove={listHandlers.onMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={listHandlers.onClick}
        onMouseDown={(e) => e.preventDefault()}
        className={cn(
          "relative flex flex-col gap-1 p-1.5 outline-none data-[empty]:p-0",
          className
        )}
        {...props}
      >
        {fill && (
          <FluidHoverHighlight
            hover={fill}
            instant={fill.held}
            fullWidth
            className="rounded-[15px] border-y border-transparent bg-clip-padding [corner-shape:var(--button-corner)]"
          />
        )}
        {sections.map((section, sectionIndex) => {
          const headingId = section.heading
            ? `${listId}-group-${sectionIndex}`
            : undefined
          return (
            <div
              key={section.id}
              role="group"
              aria-labelledby={headingId}
              className="flex flex-col"
            >
              {section.heading && (
                <div
                  id={headingId}
                  role="presentation"
                  className={cn(
                    "flex shrink-0 items-center text-(--prose-quiet)",
                    "text-caption",
                    "h-7 px-2"
                  )}
                >
                  {section.heading}
                </div>
              )}
              {section.items.map((item, i) => {
                const index = section.start + i
                return (
                  <CommandMenuIndexContext.Provider
                    key={item.value}
                    value={index}
                  >
                    {renderItem(item, index)}
                  </CommandMenuIndexContext.Provider>
                )
              })}
            </div>
          )
        })}
      </div>
      {/* The empty state (role=status) sits beside the listbox, not in it:
          a listbox may only own options and groups. */}
      {children}
    </ScrollArea>
  )
}

export type CommandMenuEmptyProps = HTMLAttributes<HTMLDivElement>

function CommandMenuEmpty({
  className,
  ref,
  ...props
}: CommandMenuEmptyProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  const { rows } = useCommandMenu()
  if (rows.length > 0) return null
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      data-slot="command-menu-empty"
      className={cn(
        "flex flex-1 flex-col px-3 py-6 text-center text-muted-foreground",
        "text-body",
        className
      )}
      {...props}
    />
  )
}

export type CommandMenuShortcutProps = HTMLAttributes<HTMLElement> &
  Readonly<{
    keys: string | ReadonlyArray<string>
    keyLabels: KeyLabels
  }>

// A pill in the input row naming what the open page acts on: a ticket, a
// sprint, the selection.
// A chip in the command menu's input: the page's context (a ticket, a
// sprint) or a selected ticket, with an optional trailing remove button or
// shortcut that runs to the edge. `count` is the quiet "+N more".
const COMMAND_MENU_CHIP_VARIANT = {
  label:
    "gap-1.5 px-2 text-body has-[>:is(button,[data-slot=command-menu-shortcut]):last-child]:pr-0 [&>[data-slot=command-menu-shortcut]]:ml-0 [&>[data-slot=command-menu-shortcut]]:self-stretch [&>[data-slot=command-menu-shortcut]>*]:h-full [&>[data-slot=command-menu-shortcut]>*]:rounded-none [&>[data-slot=command-menu-shortcut]>*]:px-1.5",
  count: "px-2 text-caption text-muted-foreground"
} as const

function CommandMenuChip({
  variant = "label",
  className,
  ...props
}: ComponentProps<"span"> &
  Readonly<{ variant?: keyof typeof COMMAND_MENU_CHIP_VARIANT }>) {
  return (
    <span
      data-slot="command-menu-chip"
      className={cn(
        "inline-flex h-6 items-center rounded-[7px] bg-hover",
        COMMAND_MENU_CHIP_VARIANT[variant],
        className
      )}
      {...props}
    />
  )
}

// The command menu's shortcut caps are Kbd's (KbdShortcut), pushed to the
// row's end.
function CommandMenuShortcut({
  className,
  ...props
}: CommandMenuShortcutProps & Readonly<{ ref?: Ref<HTMLElement> }>) {
  return (
    <KbdShortcut
      data-slot="command-menu-shortcut"
      className={cn("ml-auto", className)}
      {...props}
    />
  )
}

export type CommandMenuItemProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "onSelect"
> &
  Readonly<{
    value: string
    children: ReactNode
    variant?: "default" | "destructive"
    // detail: a second line under the label (a matched comment, a
    // description); the caller lays out its columns.
    layout?: "row" | "detail"
    // Set aside: already added, or waiting while another row is chosen.
    dimmed?: boolean
    // The current choice in a picker: filled like a dropdown's checked
    // row, so it stays visible while the highlight is elsewhere.
    checked?: boolean
  }>

const CommandMenuItem = memo(function CommandMenuItem({
  value,
  className,
  onClick,
  children,
  variant = "default",
  layout = "row",
  dimmed = false,
  checked = false,
  ref,
  ...props
}: CommandMenuItemProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  const { itemsByValue, listId, registerItem, highlight, select } =
    useCommandMenu()
  const index = useContext(CommandMenuIndexContext)
  const internalRef = useRef<HTMLDivElement | null>(null)
  const isActive = useSyncExternalStore(
    highlight.subscribe,
    () => highlight.get() === index,
    () => false
  )

  const item = itemsByValue.get(value) ?? { value, label: value }
  const Icon = item.icon

  useRegisterFluidHoverItem(
    registerItem,
    item.disabled === true ? undefined : index,
    internalRef
  )

  return (
    <div
      ref={(node) => {
        internalRef.current = node
        assignRef(ref, node)
      }}
      id={commandMenuItemId(listId, index)}
      role="option"
      aria-selected={isActive}
      aria-disabled={item.disabled === true || undefined}
      data-highlighted={isActive || undefined}
      data-disabled={item.disabled === true || undefined}
      data-fluid-hover-index={index}
      data-value={value}
      data-slot="command-menu-item"
      data-variant={variant}
      data-dimmed={dimmed || undefined}
      data-checked={checked || undefined}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) select(item)
      }}
      className={cn(
        // The dropdown menu's row, 1:1: same height, padding, type, colours
        // and icon weight, driven by the same data-highlighted attribute.
        menuItemClass,
        "group/command-item z-10 shrink-0 select-none",
        destructiveItemClass,
        menuChoiceItemClass,
        "transition-opacity duration-200 data-[dimmed]:opacity-50",
        layout === "detail" &&
          "grid h-auto items-baseline gap-x-2 gap-y-0.5 py-2",
        className
      )}
      {...props}
    >
      {Icon && <Icon strokeWidth={1.75} />}
      {children}
    </div>
  )
})

export type CommandMenuFooterProps = HTMLAttributes<HTMLDivElement> &
  Readonly<{
    children: ReactNode
    // A hairline above it, when it sits straight under the list.
    divider?: boolean
  }>

function CommandMenuFooter({
  className,
  children,
  divider = false,
  ref,
  ...props
}: CommandMenuFooterProps & Readonly<{ ref?: Ref<HTMLDivElement> }>) {
  return (
    <div
      ref={ref}
      data-slot="command-menu-footer"
      className={cn(
        "flex shrink-0 items-center overflow-hidden text-muted-foreground",
        "h-10 gap-4 px-4",
        "text-caption",
        divider && "border-t border-border/60",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

function CommandMenuFooterHint({
  label,
  keys,
  keyLabels
}: Readonly<{
  label: string
  keys: string | ReadonlyArray<string>
  keyLabels: KeyLabels
}>) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span>{label}</span>
      <CommandMenuShortcut keys={keys} keyLabels={keyLabels} className="ml-0" />
    </span>
  )
}

function useHighlightedItem() {
  const { rows, highlight } = useCommandMenu()
  const index = useSyncExternalStore(
    highlight.subscribe,
    highlight.get,
    () => null
  )
  return index === null ? undefined : rows[index]
}

export type CommandMenuDialogProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  pulseKey?: string
  shortcut?: AppHotkey | null
  title: string
  className?: string
  children: ReactNode
}>

const PULSE_SCALE = 0.99
const PULSE_PRESS = { duration: 0.09, ease: "linear" } as const
const PANEL_RESIZE = {
  type: "spring",
  stiffness: 3200,
  damping: 118,
  restDelta: 0.5
} as const

type ContentSize = Readonly<{ height: number; instant: boolean }>

const PULSE_RELEASE = {
  type: "spring",
  stiffness: 1900,
  damping: 118,
  restDelta: 0.002
} as const

// The cmd+k panel's surface, also for showing a cmd+k page in place: the
// popup skin every floating panel wears (popupSurfaceClass), at cmd+k's
// width.
const commandMenuPanelClass = `${popupSurfaceClass} flex w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden`

// What had focus while the panel was closed. Cmd+k opens from a hotkey, so
// it has no trigger to return to; without this Base UI falls back to the
// last control it remembers (an earlier popover's trigger) even after focus
// left it. Closing returns to what you were on (a row, the search field), or
// leaves focus where it is when that was the page itself.
function useFocusBeforeOpen(open: boolean) {
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (open) return undefined
    // Focus moving into or out of the panel itself (opening, the close
    // animation) is the panel's, not the page's.
    const inPanel = (node: EventTarget | Element | null) =>
      node instanceof Element &&
      node.closest('[data-slot="command-menu-dialog"]') !== null
    const remember = () => {
      const active = document.activeElement
      if (inPanel(active)) return
      opener.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null
    }
    remember()
    const forget = (event: FocusEvent) => {
      if (event.relatedTarget === null && !inPanel(event.target))
        opener.current = null
    }
    document.addEventListener("focusin", remember)
    document.addEventListener("focusout", forget)
    return () => {
      document.removeEventListener("focusin", remember)
      document.removeEventListener("focusout", forget)
    }
  }, [open])
  return opener
}

function CommandMenuDialog({
  open,
  onOpenChange,
  pulseKey,
  shortcut,
  title,
  className,
  children
}: CommandMenuDialogProps) {
  const popupRef = useRef<HTMLDivElement | null>(null)
  const lastPulseRef = useRef(pulseKey)
  const pulseOpenRef = useRef(open)
  const pulseRef = useRef<AnimationPlaybackControls | null>(null)
  const reduceMotion = useReducedMotion() ?? false
  useEffect(() => {
    const popup = popupRef.current
    const changed = lastPulseRef.current !== pulseKey
    const wasOpen = pulseOpenRef.current
    lastPulseRef.current = pulseKey
    pulseOpenRef.current = open
    if (!changed || !wasOpen || !open || popup === null || reduceMotion) return
    pulseRef.current?.stop()
    popup.style.transformOrigin = "center"
    const press = animate(popup, { scale: PULSE_SCALE }, PULSE_PRESS)
    pulseRef.current = press
    void press.then(() => {
      if (pulseRef.current !== press) return
      const release = animate(popup, { scale: 1 }, PULSE_RELEASE)
      pulseRef.current = release
      void release.then(() => {
        if (pulseRef.current !== release) return
        pulseRef.current = null
        popup.style.transformOrigin = ""
      })
    })
  }, [pulseKey, open, reduceMotion])
  useEffect(() => () => pulseRef.current?.stop(), [])
  const [content, setContent] = useState<ContentSize | null>(null)
  const observeContent = useCallback((node: HTMLDivElement | null) => {
    if (node === null) return undefined
    const measure = () => {
      node.style.height = "auto"
      const height = node.offsetHeight
      node.style.height = ""
      if (height === 0) return
      const active = document.activeElement
      const typing =
        (active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable)) &&
        node.contains(active)
      setContent((previous) =>
        previous?.height === height
          ? previous
          : { height, instant: previous === null || typing }
      )
    }
    const resizes = new ResizeObserver(measure)
    resizes.observe(node)
    const mutations = new MutationObserver(measure)
    mutations.observe(node, { childList: true, subtree: true })
    return () => {
      resizes.disconnect()
      mutations.disconnect()
      setContent(null)
    }
  }, [])
  useHotkey(shortcut, (event) => {
    if (!event.repeat) onOpenChange(true)
  })
  const opener = useFocusBeforeOpen(open)

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-slot="command-menu-backdrop"
          className="fixed inset-0 bg-black/15 data-[closed]:animate-out data-[closed]:fade-out-0 data-[open]:animate-in data-[open]:fade-in-0 motion-reduce:animate-none dark:bg-black/40"
        />
        <DialogPrimitive.Popup
          ref={popupRef}
          data-slot="command-menu-dialog"
          finalFocus={() =>
            opener.current?.isConnected === true && opener.current
          }
          className={cn(
            commandMenuPanelClass,
            "fixed inset-x-0 top-[round(down,max(12dvh,calc(50dvh-220px)),1px)] mx-auto",
            "origin-top data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-[0.98] data-[open]:animate-in data-[open]:fade-in-0 data-[open]:zoom-in-[0.98] motion-reduce:animate-none",
            className
          )}
        >
          <DialogPrimitive.Title className="sr-only">
            {title}
          </DialogPrimitive.Title>
          <PopupHotkeyScope open={open}>
            <CloseOnShortcut
              shortcut={shortcut}
              onClose={() => onOpenChange(false)}
            />
          </PopupHotkeyScope>
          <motion.div
            className="overflow-hidden"
            initial={false}
            animate={content === null ? {} : { height: content.height }}
            transition={
              reduceMotion || content === null || content.instant
                ? { duration: 0 }
                : PANEL_RESIZE
            }
          >
            <div
              ref={observeContent}
              className="flex h-full max-h-[min(440px,76dvh)] flex-col [&_:has([data-slot=composer-body])]:min-h-0"
            >
              {children}
            </div>
          </motion.div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// The palette's own shortcut, heard inside the palette's hotkey scope, so
// pressing it again closes the palette instead of reopening it.
function CloseOnShortcut({
  shortcut,
  onClose
}: Readonly<{ shortcut: AppHotkey | null | undefined; onClose: () => void }>) {
  useHotkey(shortcut, (event) => {
    if (!event.repeat) onClose()
  })
  return null
}

// A choice's check. Unchecked rows keep the space, so labels line up.
// "mixed" (some of a selection have it) shows a dash.
function CommandMenuCheck({
  checked,
  label
}: Readonly<{ checked: boolean | "mixed"; label: string }>) {
  const Icon = checked === "mixed" ? Minus : Check
  return (
    <span
      className={cn(
        "flex shrink-0",
        checked === false && "invisible",
        checked === "mixed" && "text-muted-foreground"
      )}
    >
      <Icon className="size-3.5" strokeWidth={1.75} />
      {checked !== false && <span className="sr-only">{label}</span>}
    </span>
  )
}

export { formatShortcut, type KeyLabels } from "../lib/shortcuts"

export {
  commandMenuItemId,
  CommandMenuCheck,
  useCommandMenu,
  CommandMenu,
  CommandMenuDialog,
  commandMenuPanelClass,
  CommandMenuTabs,
  CommandMenuInput,
  CommandMenuList,
  CommandMenuEmpty,
  CommandMenuItem,
  CommandMenuChip,
  CommandMenuShortcut,
  CommandMenuFooter,
  CommandMenuFooterHint,
  useHighlightedItem
}
