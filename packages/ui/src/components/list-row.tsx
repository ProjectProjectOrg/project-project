import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject
} from "react"
import { flushSync } from "react-dom"

import type { ItemRect } from "../hooks/useFluidHover"
import { cn } from "../lib/utils"
import { FluidHoverHighlight } from "./fluid-hover-highlight"
import { itemLayerClass, itemSurfaceClass } from "./item-link"
import { HoverSide } from "./tooltip"

/*
 * A ticket in a list: one row of the list's grid, with a slot per column so
 * every row lines up. Each row is a subgrid of `listGridClassName`, which the
 * list sets on the element holding the rows.
 *
 *   <div className={listGridClassName}>
 *     <ListRow
 *       link={<ItemLink render={<Link … />} aria-label="ATL-23 Fix login" />}
 *       lead={<Checkbox … />}
 *       status={<StatusButton … />}
 *       priority={<PriorityButton … />}
 *       ticketKey={<TicketKey value="ATL-23" />}
 *       title={<ListRowTitle>Fix login</ListRowTitle>}
 *       trailing={<>…chips…</>}
 *       estimate={…}
 *       assignee={…}
 *     />
 *   </div>
 *
 * Columns, left to right: lead (the selection checkbox, revealed on hover),
 * status, priority, key, title with trailing chips and estimate, and
 * assignee. The estimate belongs to its row, not a list column: a row with
 * one moves its own chips aside without widening any other row. The CSS
 * variables `--list-lead`, `--list-lead-gap`, `--list-icon` and
 * `--list-row-gap` (theme.css) size the leading columns, so section headers
 * can line up with them; `--ticket-key-width` (set by the
 * list) keeps keys of different lengths one width. A row that isn't a ticket
 * (a sprint) leaves out priority and key; its title then starts where a
 * section header's label does.
 */

// A row's height in px, for lists that lay rows out themselves (the
// virtualized backlog): 24px fields and 8px above and below.
export const listRowHeight = 40

export const listGridClassName =
  "@container/list grid gap-y-1 grid-cols-[auto_auto_auto_auto_minmax(10rem,1fr)_auto]"

const InHoverScopeContext = createContext(false)

const ROW_SELECTOR = '[data-slot="list-row"], [data-slot="inbox-row"]'

export function useRowSurfaceClass() {
  return cn(
    use(InHoverScopeContext)
      ? "in-data-keyboard-navigation:not-data-selected:has-[[data-popup-open]]:surface-lit in-data-keyboard-navigation:not-data-selected:data-[popup-open]:surface-lit"
      : "not-in-data-keyboard-navigation:hover:surface-lit not-data-selected:has-[[data-popup-open]]:surface-lit not-data-selected:data-[popup-open]:surface-lit",
    "isolate rounded-[20px] transition-colors [corner-shape:var(--button-corner)] in-data-keyboard-navigation:duration-0 has-[[data-item-link]:focus-visible]:duration-0 not-data-selected:has-[[data-item-link]:focus-visible]:surface-lit data-selected:bg-foreground/6"
  )
}

export const rowLinkReachClass =
  "[&>[data-item-link]]:before:absolute [&>[data-item-link]]:before:inset-x-0 [&>[data-item-link]]:before:-inset-y-0.5 [&>[data-item-link]]:before:content-['']"

// How far past a row the pointer still holds the highlight: the 4px gap
// between rows, but not a section header. It only bridges a gap with a row
// on both sides: above the first row or below the last, a list's padding
// would light a row the pointer isn't on, and moving along the heading over
// a list would flip between the heading's hover and the row's.
const HOVER_REACH = 6

type Hovered = Readonly<{ index: number; rect: ItemRect; instant: boolean }>

const sameHovered = (a: Hovered | null, b: Hovered | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.index === b.index &&
    a.instant === b.instant &&
    a.rect.top === b.rect.top &&
    a.rect.left === b.rect.left &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height)

const rowAt = (container: HTMLElement, x: number, y: number) => {
  const under = document.elementFromPoint(x, y)
  if (!under || !container.contains(under)) return null
  const rowFrom = (dy: number) => {
    const row = document
      .elementFromPoint(x, y + dy)
      ?.closest<HTMLElement>(ROW_SELECTOR)
    return row && container.contains(row) ? row : null
  }
  const above = rowFrom(-HOVER_REACH)
  return rowFrom(0) ?? (above && rowFrom(HOVER_REACH) ? above : null)
}

const openPopupRow = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(
    `:is(${ROW_SELECTOR}):is([data-popup-open], :has([data-popup-open], [data-card-open]))`
  )

/*
 * The gliding hover for a list, like the sidebar's: one highlight that
 * slides from row to row under the pointer instead of each row lighting up
 * on its own. Wrap everything that holds rows (sections included); rows
 * inside it drop their own hover fill. It hides during arrow-key
 * navigation, where the focused row shows instead. While a row has a menu
 * or preview card open, the highlight stays on it when the pointer leaves
 * for the popup, so the row is never lit twice.
 * Only the row under the pointer is found and measured, at most once a
 * frame, so rows mounting as a virtual list scrolls cost nothing here.
 */
export function ListHoverScope({
  className,
  children
}: Readonly<{ className?: string; children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null)
  const ids = useRef(new WeakMap<Element, number>())
  const nextId = useRef(0)
  const point = useRef<Readonly<{ x: number; y: number }> | null>(null)
  const frame = useRef(0)
  const scrolled = useRef(false)
  const sessionRef = useRef(0)
  const targetRow = useRef<HTMLElement | null>(null)
  const targetRect = useRef<ItemRect | null>(null)
  const litRow = useRef<HTMLElement | null>(null)
  const held = useRef<HTMLElement | null>(null)
  const [hovered, setHovered] = useState<Hovered | null>(null)

  const track = useCallback(() => {
    frame.current = 0
    const container = ref.current
    const at = point.current
    if (!container) return
    const paused =
      container
        .closest("[data-scroll-root]")
        ?.hasAttribute("data-scroll-active") ?? false
    if (paused) return
    const instant = scrolled.current
    scrolled.current = false
    const open = openPopupRow(container)
    if (open) held.current = open
    const row =
      (at && rowAt(container, at.x, at.y)) ??
      open ??
      (held.current?.isConnected ? held.current : null)
    if (at && !row) {
      const under = document.elementFromPoint(at.x, at.y)
      if (!under || !container.contains(under)) point.current = null
    }
    targetRow.current = row
    if (litRow.current !== row) {
      litRow.current?.removeAttribute("data-hover-highlight")
      litRow.current = null
    }
    if (!row) {
      targetRect.current = null
      setHovered(null)
      return
    }
    let index = ids.current.get(row)
    if (index === undefined) {
      nextId.current += 1
      index = nextId.current
      ids.current.set(row, index)
    }
    const box = container.getBoundingClientRect()
    const scale =
      container.offsetWidth > 0 ? box.width / container.offsetWidth : 1
    const r = row.getBoundingClientRect()
    const next = {
      index,
      instant,
      rect: {
        top: (r.top - box.top) / scale,
        left: (r.left - box.left) / scale,
        width: r.width / scale,
        height: r.height / scale
      }
    }
    targetRect.current = next.rect
    setHovered((current) => (sameHovered(current, next) ? current : next))
  }, [])

  const arrive = useCallback((rect: ItemRect) => {
    const row = targetRow.current
    const target = targetRect.current
    if (!row || !target || litRow.current === row) return
    // Only the highlight heading for the target counts, not one fading out.
    if (rect.top !== target.top || rect.left !== target.left) return
    row.setAttribute("data-hover-highlight", "")
    litRow.current = row
  }, [])

  const schedule = useCallback(() => {
    if (frame.current === 0) frame.current = requestAnimationFrame(track)
  }, [track])

  useEffect(() => {
    const container = ref.current
    const scrollRoot = container?.closest("[data-scroll-root]")
    const root = scrollRoot ?? window
    const onScroll = () => {
      const wasHeld = held.current !== null
      held.current = null
      if (point.current || wasHeld) schedule()
    }
    root.addEventListener("scroll", onScroll, { passive: true })
    const scrolling = new MutationObserver(() => {
      if (scrollRoot?.hasAttribute("data-scroll-active")) {
        scrolled.current = true
        schedule()
        return
      }
      // The highlight shows again this frame: move it to the row now, not after a paint on the old one.
      cancelAnimationFrame(frame.current)
      flushSync(track)
    })
    if (scrollRoot) {
      scrolling.observe(scrollRoot, { attributeFilter: ["data-scroll-active"] })
    }
    // Content ignores the pointer while scrolling, so follow it from the document.
    const onPausedMove = (event: MouseEvent) => {
      if (scrollRoot?.hasAttribute("data-scroll-active"))
        point.current = { x: event.clientX, y: event.clientY }
      if (
        held.current &&
        container &&
        !(event.target instanceof Node && container.contains(event.target)) &&
        !openPopupRow(container)
      ) {
        held.current = null
        schedule()
      }
    }
    document.addEventListener("mousemove", onPausedMove, { passive: true })
    const popups = new MutationObserver(schedule)
    if (container) {
      popups.observe(container, {
        subtree: true,
        attributeFilter: ["data-popup-open", "data-card-open"]
      })
    }
    return () => {
      root.removeEventListener("scroll", onScroll)
      scrolling.disconnect()
      document.removeEventListener("mousemove", onPausedMove)
      popups.disconnect()
      cancelAnimationFrame(frame.current)
      litRow.current?.removeAttribute("data-hover-highlight")
    }
  }, [schedule, track])

  const itemRects: Array<ItemRect | undefined> = []
  if (hovered !== null) itemRects[hovered.index] = hovered.rect
  const hover = {
    activeIndex: hovered?.index ?? null,
    itemRects,
    isMeasured: true,
    sessionRef
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the highlight's pointer tracking; the rows are links of their own
    <div
      ref={ref}
      data-slot="list-hover-scope"
      onMouseEnter={(event) => {
        if (!targetRow.current) sessionRef.current += 1
        point.current = { x: event.clientX, y: event.clientY }
        schedule()
      }}
      onMouseMove={(event) => {
        // Menus and cards opened from a row are portaled, but React still
        // bubbles their pointer events here.
        if (
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return
        held.current = null
        point.current = { x: event.clientX, y: event.clientY }
        schedule()
      }}
      onMouseLeave={(event) => {
        // Content dropping pointer events while scrolling reads as leaving.
        if (event.currentTarget.closest("[data-scroll-active]")) return
        held.current = null
        point.current = null
        schedule()
      }}
      className={cn("relative", className)}
    >
      <FluidHoverHighlight
        hover={hover}
        instant={hovered?.instant}
        onArrive={arrive}
        className="rounded-[20px] [corner-shape:var(--button-corner)] in-data-keyboard-navigation:invisible in-data-scroll-active:invisible"
      />
      <InHoverScopeContext value={true}>{children}</InHoverScopeContext>
    </div>
  )
}

type ListRowProps = Omit<ComponentProps<"div">, "title" | "ref"> &
  Readonly<{
    // The row's element, for anchoring popups to it.
    ref?: RefObject<HTMLDivElement | null>
    // An ItemLink stretched over the row, so a click anywhere opens it.
    link?: ReactNode
    lead?: ReactNode
    status?: ReactNode
    priority?: ReactNode
    ticketKey?: ReactNode
    title: ReactNode
    trailing?: ReactNode
    estimate?: ReactNode
    assignee?: ReactNode
    // Picked in a multi-select: a tinted fill instead of the hover.
    selected?: boolean
    // "embedded" drops the row's own hover and corners, for a row inside
    // another surface that already has them (the dashboard's cards).
    variant?: "standalone" | "embedded"
    // Disables the row's controls (status, priority, estimate, assignee), for
    // someone who can only look.
    disabled?: boolean
  }>

export function ListRow({
  link,
  lead,
  status,
  priority,
  ticketKey,
  title,
  trailing,
  estimate,
  assignee,
  selected = false,
  variant = "standalone",
  disabled = false,
  className,
  ref,
  ...props
}: ListRowProps) {
  const surface = useRowSurfaceClass()
  const ticketColumns = priority !== undefined || ticketKey !== undefined
  return (
    // Every hover in it opens below, tooltips and cards alike.
    <HoverSide side="bottom">
      <div
        ref={ref}
        data-slot="list-row"
        data-selected={selected || undefined}
        {...props}
        className={cn(
          "group/reveal relative col-span-full grid grid-cols-subgrid items-center gap-x-(--list-row-gap) py-2 pr-3 pl-(--list-pad-start) text-left outline-none",
          "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]",
          lead !== undefined && "pointer-coarse:not-in-data-selecting:pl-px",
          itemSurfaceClass,
          variant === "standalone" && surface,
          rowLinkReachClass,
          className
        )}
      >
        {link}
        <span
          className={cn(
            itemLayerClass,
            "box-content flex w-(--list-lead) justify-center pr-[calc(var(--list-lead-gap)-var(--list-row-gap))]",
            // Touch has no hover to reveal it: it folds away until the list
            // is selecting (`data-selecting` on an ancestor).
            "duration-150 ease-standard pointer-coarse:not-in-data-selecting:invisible pointer-coarse:not-in-data-selecting:w-0 pointer-coarse:not-in-data-selecting:pr-0 pointer-coarse:not-in-data-selecting:opacity-0 motion-safe:pointer-coarse:transition-[width,padding,opacity]"
          )}
        >
          {lead}
        </span>
        <Fields disabled={disabled}>
          <span
            className={cn(
              itemLayerClass,
              "flex w-(--list-icon) justify-center"
            )}
          >
            {status}
          </span>
          {ticketColumns && (
            <>
              <span className={cn(itemLayerClass, "inline-flex")}>
                {priority}
              </span>
              {/* The key reads at the title's size, like a parent's key before
                the title (ListRowCrumbs), so the row keeps one text size. */}
              <span className="shrink-0 text-body [&>[data-slot=ticket-key]]:text-body">
                {ticketKey}
              </span>
            </>
          )}
        </Fields>
        <div
          className={cn(
            "row-start-1 grid min-w-0 grid-cols-[minmax(10rem,1fr)_minmax(0,auto)_auto] items-center gap-x-(--list-row-gap) self-stretch has-[[data-row-estimate]:empty]:grid-cols-[minmax(10rem,1fr)_minmax(0,auto)]",
            "@max-lg/list:grid-cols-[minmax(0,1fr)_auto] @max-lg/list:has-[[data-row-estimate]:empty]:grid-cols-[minmax(0,1fr)]",
            ticketColumns ? "col-start-5" : "col-span-3 col-start-3"
          )}
        >
          {/* Chips that don't fit wrap onto a second line that is clipped
            away, so whole chips drop out instead of being cut in half. In a
            narrow list they wrap beside the title, which takes back the room
            of the ones that dropped. The 4px padding on every side keeps
            focus rings inside the clip. */}
          <div className="contents @max-lg/list:-m-1 @max-lg/list:flex @max-lg/list:h-8 @max-lg/list:min-w-0 @max-lg/list:flex-wrap @max-lg/list:items-center @max-lg/list:gap-1 @max-lg/list:overflow-hidden @max-lg/list:p-1">
            <div
              className={cn(
                "flex min-w-0 items-center self-stretch pl-1 @max-lg/list:h-6",
                ticketColumns
                  ? "@max-lg/list:flex-[1_1_8rem]"
                  : "@max-lg/list:flex-[1_1_4rem]"
              )}
            >
              {title}
            </div>
            <div className="-m-1 flex h-8 min-w-0 flex-wrap items-center justify-end gap-1 overflow-hidden p-1 @max-lg/list:contents [&>fieldset>span:empty]:hidden">
              {trailing}
            </div>
          </div>
          <Fields disabled={disabled}>
            <div data-row-estimate="" className="flex empty:hidden">
              {estimate}
            </div>
          </Fields>
        </div>
        <Fields disabled={disabled}>
          <div className="hidden justify-end sm:flex">{assignee}</div>
        </Fields>
      </div>
    </HoverSide>
  )
}

function Fields({
  disabled,
  children
}: Readonly<{ disabled: boolean; children: ReactNode }>) {
  return disabled ? (
    <fieldset disabled className="contents">
      {children}
    </fieldset>
  ) : (
    children
  )
}

// The title text: one line, truncated, in the row's weight.
export function ListRowTitle({
  variant = "default",
  className,
  ...props
}: ComponentProps<"span"> &
  Readonly<{
    variant?: "default" | "quiet"
  }>) {
  return (
    <span
      data-slot="list-row-title"
      className={cn(
        "min-w-0 truncate text-body",
        variant === "default" ? "font-semibold" : "font-normal",
        className
      )}
      {...props}
    />
  )
}

export type { ListRowProps }
