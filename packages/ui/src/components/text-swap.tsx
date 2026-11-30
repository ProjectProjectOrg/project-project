import "@scritto/react"
import type { Scritto as ScrittoElement } from "@scritto/react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from "react"

import { transitions } from "../lib/springs"
import { cn } from "../lib/utils"

/*
 * TextSwap: a value that just changed, rolled into place.
 *
 *   <TextSwap icon={<TypeGlyph type={type} />}>{label}</TextSwap>
 *
 * The text goes through Scritto (https://scrit.to): it keeps the letters the
 * old and new value share and rolls the rest out and in, glyph by glyph,
 * easing the width as it goes. An optional icon beside it crossfades on the
 * same change.
 *
 * The rule: whenever a control shows a value the user just changed (a
 * select's chosen option, a toggle's label, a tooltip moving to the next
 * button), the change plays through TextSwap.
 */

// The house curve (--ease-standard), not Scritto's springy default: with it
// a growing value eases out evenly instead of landing half its width in the
// first frame.
const EASING = "cubic-bezier(0.22, 1, 0.36, 1)"
const EASE_STANDARD = [0.22, 1, 0.36, 1] as const

const DURATION = {
  // A normal change of state.
  normal: transitions.morph.duration * 1000,
  // Paired with a 180ms move, like a tooltip gliding to the next trigger.
  fast: transitions.presence.duration * 1000
} as const

type TextSwapProps = Readonly<{
  // The value. Scritto animates text only, so it has to be a string.
  children: string
  // An icon before the text; it crossfades when `iconKey` changes.
  icon?: ReactNode
  // Which icon is showing. Defaults to the text, which suits icons that
  // follow the value (a ticket type's glyph, a sprint's state).
  iconKey?: string
  speed?: keyof typeof DURATION
  // Also announce the new text politely to screen readers. Scritto exposes
  // the value as a labelled image, which isn't read out when it changes;
  // use this for lines whose change matters on its own (a live hint).
  announce?: boolean
  // Let a long value wrap onto more lines. Otherwise it stays on one line,
  // clipped at the width it's given.
  wrap?: boolean
  truncate?: boolean
  animate?: boolean
  className?: string
}>

function TextSwap({
  children,
  icon,
  iconKey,
  speed = "normal",
  announce = false,
  wrap = false,
  truncate = false,
  animate = true,
  className
}: TextSwapProps) {
  const hasIcon = icon != null
  const swap = (
    <span
      data-slot="text-swap"
      data-leading-icon={hasIcon || undefined}
      // Empty text (a value rolling out to nothing) has nothing to read.
      aria-hidden={announce || children === "" || undefined}
      className={cn(
        "inline-flex max-w-full min-w-0 items-center",
        wrap ? "whitespace-normal" : "whitespace-nowrap",
        className
      )}
    >
      {hasIcon && <IconSwap id={iconKey ?? children}>{icon}</IconSwap>}
      <span
        data-slot="text-swap-label"
        className={cn(
          "min-w-0",
          truncate
            ? "truncate has-[>scritto-text]:text-clip"
            : wrap
              ? "max-w-full"
              : "overflow-x-clip"
        )}
      >
        <SwapText
          value={children}
          duration={DURATION[speed]}
          wrap={wrap}
          truncate={truncate}
          animate={animate}
        />
      </span>
    </span>
  )
  if (!announce) return swap
  return (
    <span
      aria-live="polite"
      data-leading-icon={hasIcon || undefined}
      className="flex min-w-0"
    >
      <span className="sr-only">{children}</span>
      {swap}
    </span>
  )
}

// Scritto is a custom element with its own shadow root, costly to mount by
// the hundred (every row of a long list carries one). So a value shows as
// plain text until it first changes; only then does Scritto take over, put
// in with the old value and moved to the new one, so that change rolls too.
function SwapText({
  value,
  duration,
  wrap,
  truncate,
  animate
}: Readonly<{
  value: string
  duration: number
  wrap: boolean
  truncate: boolean
  animate: boolean
}>) {
  // `from` is what the current animation started on; `last` the value the
  // previous render showed, which decides how this change plays.
  const [swap, setSwap] = useState({
    from: value,
    last: value,
    live: false,
    fade: false
  })
  const settle = useCallback(
    (from: string) => setSwap({ from, last: from, live: false, fade: false }),
    []
  )
  if (!swap.live && swap.from === value) return value
  if (value !== swap.last || !swap.live) {
    // Each change picks roll or fade from the two values it's between; a
    // switch starts the other one on the value just shown.
    const fade = Math.max(swap.last.length, value.length) > LONG_TEXT
    setSwap({
      from: fade === swap.fade && swap.live ? swap.from : swap.last,
      last: value,
      live: true,
      fade
    })
  }
  if (swap.fade) {
    return (
      <FadeText
        key={`fade:${swap.from}`}
        from={swap.from}
        value={value}
        duration={duration}
        animate={animate}
        onSettled={truncate ? settle : undefined}
      />
    )
  }
  return (
    <LiveText
      key={`roll:${swap.from}`}
      from={swap.from}
      value={value}
      duration={duration}
      wrap={wrap}
      animate={animate}
      onSettled={truncate ? settle : undefined}
    />
  )
}

// Past this many characters a value crossfades instead of rolling. Scritto
// animates every changed glyph on its own (a blur, a lift and a stagger),
// so a sentence swapping for another (a tooltip's hint) animates a couple
// of hundred blurred glyphs at once and stutters, and a roll that long
// can't be read anyway.
const LONG_TEXT = 48

/**
 * A long value's change: the old text fades out while the new one fades in,
 * stacked in one cell. One fade per value, however long it is.
 */
function FadeText({
  from,
  value,
  duration,
  animate,
  onSettled
}: Readonly<{
  from: string
  value: string
  duration: number
  animate: boolean
  onSettled?: (value: string) => void
}>) {
  // The value it was before Scritto would have taken over: it fades out
  // once, beside the first new value; later changes fade into each other.
  const [ghost, setGhost] = useState<string | null>(from)
  const transition = {
    duration: animate ? duration / 1000 : 0,
    ease: EASE_STANDARD
  }
  return (
    <span className="inline-grid">
      <AnimatePresence>
        {ghost === null || ghost === value ? null : (
          <motion.span
            key={`from:${ghost}`}
            aria-hidden
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            transition={transition}
            onAnimationComplete={() => setGhost(null)}
            className="col-start-1 row-start-1"
          >
            {ghost}
          </motion.span>
        )}
        <motion.span
          key={value}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={transition}
          onAnimationComplete={() => onSettled?.(value)}
          className="col-start-1 row-start-1"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

const isScritto = (element: HTMLElement | null): element is ScrittoElement =>
  element !== null && "update" in element && "setOptions" in element

function LiveText({
  from,
  value,
  duration,
  wrap,
  animate,
  onSettled
}: Readonly<{
  from: string
  value: string
  duration: number
  wrap: boolean
  animate: boolean
  onSettled?: (value: string) => void
}>) {
  const ref = useRef<HTMLElement>(null)
  const started = useRef(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!isScritto(element)) return
    element.setOptions({ transition: { duration, easing: EASING } })
    if (!started.current) {
      started.current = true
      element.update(from, false)
    }
    element.update(value, animate)
    if (onSettled === undefined) return
    let cancelled = false
    const frame = window.requestAnimationFrame(() => {
      const animations = [
        ...element.getAnimations(),
        ...(element.shadowRoot?.getAnimations() ?? [])
      ]
      void Promise.allSettled(
        animations.map((animation) => animation.finished)
      ).then(() => {
        if (!cancelled) onSettled(value)
      })
    })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
    }
  }, [from, value, duration, animate, onSettled])
  return (
    <scritto-text
      ref={ref}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Scritto hides its glyphs; the label is the value, as @scritto/react sets it
      role="img"
      aria-label={value}
      // Scritto forces white-space: normal (!important) on any value with a
      // space, so only a box as wide as the whole value keeps it on one line.
      className={wrap ? undefined : "inline-block w-max"}
    />
  )
}

// The icon beside a value: the old one fades and shrinks out while the new
// one fades and grows in, stacked in one cell so nothing moves. With reduced
// motion it only fades (the app has no MotionConfig, so ask here).
function IconSwap({
  id,
  children
}: Readonly<{ id: string; children: ReactNode }>) {
  const scale = (useReducedMotion() ?? false) ? 1 : 0.8
  return (
    <span className="inline-grid shrink-0 place-items-center">
      <AnimatePresence initial={false}>
        <motion.span
          key={id}
          initial={{ opacity: 0, scale }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale }}
          transition={transitions.fade}
          className="col-start-1 row-start-1 inline-flex"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

export { TextSwap }
export type { TextSwapProps }
