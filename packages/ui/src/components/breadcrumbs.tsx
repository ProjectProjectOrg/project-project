import { useRender } from "@base-ui/react/use-render"
import { m as motion, useReducedMotion } from "motion/react"
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  use,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode
} from "react"

import {
  useFluidHover,
  useRegisterFluidHoverItem,
  type UseFluidHoverReturn
} from "../hooks/useFluidHover"
import { cn } from "../lib/utils"
import { enter, exit, fadeOnly, hidden } from "../lib/widthPresence"
import { FluidHoverHighlight } from "./fluid-hover-highlight"
import { ChevronRight } from "./icons"
import { TextSwap } from "./text-swap"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/*
 * Breadcrumbs: where the page sits, as a trail of links ending in the page.
 *
 *   <Breadcrumbs label={m.nav_breadcrumb_label()}>
 *     <BreadcrumbItem key="projects" label="Projects" render={<Link … />} />
 *     <BreadcrumbItem key="project" label={project.name} render={<Link … />} />
 *   </Breadcrumbs>
 *
 * The chevron sits inside the crumb it follows, so crumbs lie flush and the
 * highlight glides between them without a gap. A crumb whose `render` opens a
 * popup has no second chevron: its own turns down.
 *
 * The trail is one contained thing that animates its own changes. A crumb
 * that stays (same key) and changes its text rolls through TextSwap: moving
 * between projects keeps the project crumb and swaps its name. A crumb that
 * comes or goes grows or shrinks in width as it fades and blurs, so the
 * crumbs around it slide along instead of jumping. A crumb's key is its
 * identity: key the project and ticket crumbs by their role, so another
 * project reads as a swap, and fixed crumbs by their label.
 */

type Position = Readonly<{
  index: number
  isLast: boolean
  // At its full width: not opening or closing.
  open: boolean
  // Unset while the crumb leaves: it takes no hover.
  register: UseFluidHoverReturn["registerItem"] | undefined
}>

const PositionContext = createContext<Position | null>(null)

type BreadcrumbsProps = Readonly<{
  // The nav's accessible name ("Breadcrumb").
  label: string
  // The crumb a phone shows beside the page. Its parent when left out.
  phoneKey?: string
  children: ReactNode
  className?: string
}>

// A crumb on screen: one the caller passed (live), or one that is leaving and
// keeps its last element and place until its exit finishes.
type Entry = Readonly<{
  key: string
  element: ReactElement
  index: number
  isLast: boolean
  // Shown on a phone too. A leaving crumb keeps it, so one that was hidden
  // there doesn't flash past on its way out.
  onPhone: boolean
  // The live crumb this one sat in front of when it left; it stays in front
  // of it while it shrinks, or goes last when nothing followed it.
  before: string | null
}>

// The first crumb is always the same crumb, whatever its key: the trail's
// root (Projects, Dashboard) rolls into its new name through TextSwap
// instead of leaving and entering.
const ROOT = "root"
// Children.toArray prefixes keys by where an element sits (".$project" as a
// direct child, ".0:$project" inside an array) and escapes "=" and ":". Strip
// that, so a crumb is its caller's key wherever the caller put it.
const ownKey = (key: string) =>
  key
    .slice(key.lastIndexOf("$") + 1)
    .replace(/=([02])/gu, (_, code: string) => (code === "0" ? "=" : ":"))

const keyOf = (element: ReactElement, index: number) =>
  index === 0 ? ROOT : ownKey(String(element.key))

// Live crumbs in the caller's order, each leaving crumb right in front of the
// crumb it preceded. So a crumb that replaces another (Dashboard for
// Projects) grows in front of the ones that are leaving, never behind them.
function arrange(live: ReadonlyArray<Entry>, leaving: ReadonlyArray<Entry>) {
  const out: Array<Entry & { leaving: boolean }> = []
  for (const entry of live) out.push({ ...entry, leaving: false })
  for (const entry of leaving) {
    const at =
      entry.before === null
        ? -1
        : out.findIndex((other) => other.key === entry.before)
    const placed = { ...entry, leaving: true }
    if (at === -1) out.push(placed)
    else out.splice(at, 0, placed)
  }
  return out
}

function Breadcrumbs({
  label,
  phoneKey,
  children,
  className
}: BreadcrumbsProps) {
  const reduce = useReducedMotion() ?? false
  const trailRef = useRef<HTMLDivElement>(null)
  const hover = useFluidHover(trailRef, { axis: "x" })
  const elements = Children.toArray(children).filter(isValidElement)
  const last = elements.length - 1
  const named = elements.findIndex(
    (element, index) => keyOf(element, index) === phoneKey
  )
  const besidePage = named === -1 ? last - 1 : named
  const live: ReadonlyArray<Entry> = elements.map((element, index) => ({
    key: keyOf(element, index),
    element,
    index,
    isLast: index === last,
    onPhone: index === last || index === besidePage,
    before: null
  }))

  // Presence by hand, not AnimatePresence: a leaving crumb has to stay in the
  // flow (to shrink its width, as the enter grows it) and in a place we pick.
  const [shown, setShown] = useState<ReadonlyArray<Entry>>(live)
  // The crumbs that are fully open: the ones the trail mounts with, which
  // appear as they are, and later ones once their width has opened.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(live.map((entry) => entry.key))
  )
  const [leaving, setLeaving] = useState<ReadonlyArray<Entry>>([])
  const liveKeys = live.map((entry) => entry.key)
  const shownKeys = shown.map((entry) => entry.key)
  if (liveKeys.join("\u0000") !== shownKeys.join("\u0000")) {
    const kept = new Set(liveKeys)
    const gone: Array<Entry> = []
    for (const entry of shown) {
      if (kept.has(entry.key)) continue
      const after = shown.slice(entry.index + 1).find((o) => kept.has(o.key))
      gone.push({ ...entry, before: after?.key ?? null })
    }
    setShown(live)
    // A crumb that left and comes back has to animate in again.
    if (gone.length > 0)
      setOpen((current) => {
        const next = new Set(current)
        for (const entry of gone) next.delete(entry.key)
        return next
      })
    setLeaving((current) => [
      ...current.filter((entry) => !kept.has(entry.key)),
      ...gone
    ])
  }
  const drop = (key: string) =>
    setLeaving((current) => current.filter((entry) => entry.key !== key))

  return (
    <nav
      aria-label={label}
      data-slot="breadcrumbs"
      className={cn(
        // Clipped a few px out, so focus rings still show.
        "-ml-2 flex min-w-0 overflow-clip text-body text-muted-foreground [overflow-clip-margin:4px] max-lg:ml-0",
        className
      )}
    >
      <div
        ref={trailRef}
        role="presentation"
        onMouseEnter={hover.handlers.onMouseEnter}
        onMouseMove={hover.handlers.onMouseMove}
        onMouseLeave={hover.handlers.onMouseLeave}
        onClick={hover.handlers.onClick}
        className="relative flex min-w-0 items-center"
      >
        <FluidHoverHighlight hover={hover} className="rounded-md" />
        {arrange(live, leaving).map((entry) => (
          <motion.span
            key={entry.key}
            // No layout animation: crumbs slide along with the widths that
            // open and close, and a measured jump (the page scrolling to the
            // top on navigation) would fly them in from far away.
            initial={
              open.has(entry.key) ? false : reduce ? fadeOnly.hidden : hidden
            }
            animate={
              entry.leaving
                ? reduce
                  ? fadeOnly.exit
                  : exit
                : reduce
                  ? fadeOnly.enter
                  : enter
            }
            onAnimationComplete={() => {
              if (entry.leaving) drop(entry.key)
              else if (!open.has(entry.key))
                setOpen((current) => new Set(current).add(entry.key))
            }}
            inert={entry.leaving || undefined}
            // Clips the crumb while its width opens or closes; the margin
            // keeps a focus ring visible once it's open.
            className={cn(
              "flex min-w-0 shrink items-center overflow-clip [overflow-clip-margin:4px] has-[[data-short]]:shrink-0",
              // The page gives way first, down to 6rem; only then do the
              // links. A short name never does. The factor is this large so
              // the links don't lose even part of a pixel before that, which
              // would cut them short.
              entry.isLast && !entry.leaving && "shrink-[100000]",
              // Only once it's open, and only on a long name: a minimum
              // would hold the width while it opens, and pad a short name
              // until it turns into a link.
              entry.isLast &&
                !entry.leaving &&
                open.has(entry.key) &&
                "min-w-24 has-[[data-short]]:min-w-0",
              !entry.onPhone && "max-lg:hidden"
            )}
          >
            <Slot
              index={entry.index}
              isLast={entry.isLast}
              open={!entry.leaving && open.has(entry.key)}
              register={entry.leaving ? undefined : hover.registerItem}
            >
              {/* Re-keyed to the crumb's identity, so the caller's own key
                    (projects, dashboard) can't remount it under the root. */}
              {cloneElement(entry.element, { key: entry.key })}
            </Slot>
          </motion.span>
        ))}
      </div>
    </nav>
  )
}

function Slot({
  index,
  isLast,
  open,
  register,
  children
}: Position & Readonly<{ children: ReactNode }>) {
  const value = useMemo(
    () => ({ index, isLast, open, register }),
    [index, isLast, open, register]
  )
  return <PositionContext value={value}>{children}</PositionContext>
}

type BreadcrumbItemProps = Readonly<{
  // The crumb's text; null while it loads, which shows a skeleton. Leave it
  // out for a crumb that is only its prefix (a parent ticket's key).
  label?: string | null
  // Read out while the label loads.
  loadingLabel?: string
  // The skeleton's width while loading, in CSS units ("12ch").
  loadingWidth?: string
  // A mono prefix before the label: a ticket's key.
  prefix?: string
  // The full name of a crumb that shows less (a parent ticket's title next
  // to its key): a tooltip under the crumb, and part of its accessible name.
  detail?: string
  // The link to render (a router Link), or a popup's trigger. The last crumb
  // is the current page and never links.
  render?: useRender.RenderProp
  animate?: boolean
}>

function BreadcrumbItem({
  label,
  loadingLabel,
  loadingWidth = "8ch",
  prefix,
  detail,
  render,
  animate = true
}: BreadcrumbItemProps) {
  const position = use(PositionContext)
  const index = position?.index ?? 0
  const isLast = position?.isLast ?? true
  const open = position?.open ?? true
  const linked = !isLast && render !== undefined
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  const measure = () => setCut(isCut(ref.current))
  useRegisterFluidHoverItem(linked ? position?.register : undefined, index, ref)

  // The last name this crumb showed. While it reloads, that name stays
  // (hidden under the skeleton) so the width doesn't move, and a new name
  // rolls in from it through TextSwap.
  const named = label === null || label === undefined ? null : label
  const [shownLabel, setShownLabel] = useState<string | null>(named)
  if (named !== null && named !== shownLabel) setShownLabel(named)
  const loading = label === null
  // Nothing to show yet: the skeleton holds the crumb's width.
  const empty = loading && shownLabel === null

  const text = (
    <span className="flex min-w-0 items-baseline">
      {/* Always mounted, so a prefix that comes or goes rolls in or out. */}
      <TextSwap
        animate={animate}
        className={cn(
          "shrink-0 text-caption/[var(--lh-body)] text-muted-foreground tabular-nums transition-[margin] duration-260",
          prefix && label !== undefined ? "mr-1.5" : "mr-0"
        )}
      >
        {prefix ?? ""}
      </TextSwap>
      {label === undefined ? null : (
        // Remounted once when the first name arrives, so it appears at its
        // width instead of rolling in from nothing.
        <TextSwap
          key={shownLabel === null ? "empty" : "named"}
          animate={animate}
          truncate
        >
          {shownLabel ?? ""}
        </TextSwap>
      )}
    </span>
  )

  // The crumb is one stable element whether it links or not, so its text
  // keeps animating when it turns from a link into the page and back. A link
  // lies over it (`render`, filling the crumb) and carries the name. A name
  // that is cut short shows in full in a tooltip under the crumb.
  const ownName = linked || detail !== undefined
  const link =
    ownName || cut ? (
      <Tooltip>
        <TooltipTrigger
          render={linked ? render : <span />}
          aria-label={
            ownName
              ? [prefix, label, detail].filter(Boolean).join(" ")
              : undefined
          }
          aria-hidden={!ownName || undefined}
          className="focus-ring absolute inset-0 z-10 rounded-md outline-offset-0 [corner-shape:inherit]"
        />
        <TooltipContent side="bottom">
          {detail ?? (cut ? shownLabel : "")}
        </TooltipContent>
      </Tooltip>
    ) : null

  return (
    <span
      ref={ref}
      data-slot="breadcrumb-item"
      data-short={(shownLabel ?? "").length <= SHORT_NAME || undefined}
      aria-current={isLast ? "page" : undefined}
      onPointerEnter={measure}
      onFocus={measure}
      className={cn(
        "group/crumb relative z-10 flex h-7 items-center rounded-md pl-2 transition-[color,scale,padding] duration-150",
        // While its width opens or closes the crumb keeps its own size and
        // is clipped, so the name is uncovered, not shortened to fit.
        open ? "min-w-0" : "shrink-0",
        isLast ? "pr-2 text-foreground" : "max-w-48 pr-1.5 max-lg:max-w-36",
        linked &&
          "hover:text-foreground hover:duration-0 has-[>:last-child:active]:scale-[0.97] has-[>[aria-haspopup][aria-expanded=true]]:text-foreground"
      )}
    >
      {/* While a crumb loads, its last name (if any) stays in place under
          the skeleton, so its width holds. The first name to arrive eases
          the crumb from the skeleton's width to its own (interpolate-size;
          browsers without it jump) and fades in. */}
      <span
        aria-hidden={ownName || loading || undefined}
        className="relative flex min-w-0 overflow-clip transition-[width] duration-260 ease-standard [interpolate-size:allow-keywords]"
        style={{ width: empty ? loadingWidth : "auto" }}
      >
        <span
          className={cn(
            "flex min-w-0 transition-opacity duration-150",
            loading ? "opacity-0" : "opacity-100"
          )}
        >
          {text}
        </span>
        {/* The fade sits on a wrapper: the skeleton's own pulse animates
            its opacity and would override a fade on it. */}
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 transition-opacity duration-150",
            loading ? "opacity-100" : "opacity-0"
          )}
        >
          <span
            className={cn(
              "block h-4 skeleton rounded bg-muted/60",
              !loading && "[animation-play-state:paused]"
            )}
          />
        </span>
      </span>
      {loading && loadingLabel !== undefined ? (
        <span className="sr-only">{loadingLabel}</span>
      ) : null}
      {/* The chevron after a crumb belongs to it, so it stays put while the
          crumbs after it swap, and only opens or closes as the crumb stops
          or starts being the last. */}
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 overflow-clip transition-[width,opacity] duration-260 ease-standard motion-reduce:transition-opacity",
          isLast ? "w-0 opacity-0" : "w-5 opacity-100"
        )}
      >
        <ChevronRight
          strokeWidth={1.75}
          className={cn(
            "ml-1.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none",
            linked && OPENS_DOWN
          )}
        />
      </span>
      {link}
    </span>
  )
}

// A name this short (in letters) says nothing once it's cut.
const SHORT_NAME = 12

// A crumb that opens a popup turns its chevron down on hover, on keyboard
// focus and while open. Touch has no hover to say so, so there it always is.
// Read from aria-haspopup, which every popup trigger sets.
const OPENS_DOWN =
  "group-[[data-fluid-hover-active]:has(>[aria-haspopup])]/crumb:rotate-90 group-has-[>[aria-haspopup]:focus-visible]/crumb:rotate-90 group-has-[>[aria-haspopup][aria-expanded=true]]/crumb:rotate-90 pointer-coarse:group-has-[>[aria-haspopup]]/crumb:rotate-90"

// Read as the pointer or focus arrives, before the tooltip could show.
const isCut = (crumb: HTMLElement | null) =>
  [...(crumb?.querySelectorAll("[data-slot=text-swap-label]") ?? [])].some(
    (label) => label.scrollWidth > label.clientWidth
  )

export { BreadcrumbItem, Breadcrumbs }
export type { BreadcrumbItemProps, BreadcrumbsProps }
