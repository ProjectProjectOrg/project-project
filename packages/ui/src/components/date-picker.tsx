import * as Data from "effect/Data"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode
} from "react"

import { useMediaQuery } from "../hooks/useMediaQuery"
import { useParseDate } from "../hooks/useParseDate"
import { lazyModule } from "../lib/lazyModule"
import { cn } from "../lib/utils"
import { Button, buttonVariants } from "./button"
import type { Calendar, DateRange } from "./calendar"
import { CalendarDays } from "./icons"
import { Kbd } from "./kbd"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { TextSwap } from "./text-swap"

/*
 * DatePicker: a trigger and a popover holding a line you type dates into,
 * the calendar, and a tray of quick picks. Typing ("fri", "nov 20", "mon
 * for 2 weeks", "monday next week until two weeks later") previews the
 * result in the calendar and ↵ applies it; clicking a day applies it too.
 * Single days and ranges; the calendar is the same Calendar as everywhere.
 * The calendar (react-day-picker) and the reader (chrono-node) load after
 * the first paint, so a page with a picker on it doesn't wait for them.
 */

const useCalendar = lazyModule(() => import("./calendar"))

export type DatePickerLabels = Readonly<{
  // The trigger's text with nothing picked.
  placeholder: string
  // The type line's placeholder, with an example or two.
  type: string
  // Shown when the typed text isn't a date.
  unreadable: string
  previousMonth: string
  nextMonth: string
  // The tray's clear action; leave out to have none.
  clear?: string
}>

type QuickPick<V> = Readonly<{ label: string; value: V }>

type SharedProps = Readonly<{
  labels: DatePickerLabels
  // The locale dates are written in ("en-GB": "20 Nov").
  locale: string
  // Days that can't be picked, e.g. { before: today }.
  disabled?: Parameters<typeof Calendar>[0]["disabled"]
  // Typed dates before today count as unreadable unless this is on.
  allowPast?: boolean
  // A line above the type line, e.g. what the date is for.
  hint?: ReactNode
  // A custom trigger (a split button, inline text). Defaults to a field.
  trigger?: ReactElement
  align?: "start" | "center" | "end"
  sideOffset?: number
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
  // A name read before the default trigger's value, when no visible label
  // wraps it ("Date: Nov 15").
  "aria-label"?: string
}>

export type DatePickerProps = SharedProps &
  (
    | Readonly<{
        mode: "single"
        value: Date | undefined
        onChange: (value: Date | undefined) => void
        quickPicks?: ReadonlyArray<QuickPick<Date>>
        format?: (value: Date) => string
      }>
    | Readonly<{
        mode: "range"
        value: DateRange
        onChange: (value: DateRange) => void
        quickPicks?: ReadonlyArray<QuickPick<DateRange>>
        format?: (value: DateRange) => string
      }>
  )

// "20 Nov" this year, "20 Nov 2027" any other, so a typed year shows.
const formatDay = (date: Date, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() === DateTime.getPart(DateTime.nowUnsafe(), "year")
        ? undefined
        : "numeric"
  }).format(date)

const formatRange = ({ from, to }: DateRange, locale: string) =>
  from === undefined
    ? ""
    : to === undefined
      ? formatDay(from, locale)
      : `${formatDay(from, locale)} – ${formatDay(to, locale)}`

const toDate = (day: DateTime.Zoned) => DateTime.toDateUtc(day)

type Preview = Data.TaggedEnum<{
  empty: {}
  unreadable: {}
  day: Readonly<{ value: Date }>
  range: Readonly<{ value: DateRange }>
}>
const Preview = Data.taggedEnum<Preview>()

const readTyped = (
  parseDate: ReturnType<typeof useParseDate>,
  text: string,
  mode: "single" | "range",
  allowPast: boolean
) => {
  if (text.trim() === "" || parseDate === null) return Preview.empty()
  const now = DateTime.nowUnsafe()
  if (mode === "single")
    return Option.match(parseDate.parseDayAt(text, now, { allowPast }), {
      onNone: () => Preview.unreadable(),
      onSome: (day) => Preview.day({ value: toDate(day) })
    })
  return Option.match(parseDate.parseRangeAt(text, now, { allowPast }), {
    onNone: () => Preview.unreadable(),
    onSome: ({ from, to }) =>
      Preview.range({
        value: {
          from: toDate(from),
          to: Option.getOrUndefined(Option.map(to, toDate))
        }
      })
  })
}

function DatePicker(props: DatePickerProps) {
  const {
    labels,
    locale,
    disabled,
    allowPast = false,
    hint,
    trigger,
    align = "start",
    sideOffset,
    className,
    "aria-label": ariaLabel
  } = props
  const [ownOpen, setOwnOpen] = useState(false)
  const open = props.open ?? ownOpen
  const setOpen = (next: boolean) => {
    if (props.open === undefined) setOwnOpen(next)
    props.onOpenChange?.(next)
  }
  // What the popup showed while open. A pick that closes it (a quick pick,
  // a typed date) also changes the value, and the exiting popup would
  // redraw with it; it fades out as it was instead.
  const [held, setHeld] = useState(props.value)
  if (open && held !== props.value) setHeld(props.value)
  const value = open ? props.value : held
  const [typed, setTyped] = useState("")
  const parseDate = useParseDate()
  const calendar = useCalendar()
  const preview = readTyped(parseDate, typed, props.mode, allowPast)
  const [month, setMonth] = useState<Date | undefined>(undefined)

  const typedDate = Preview.$is("day")(preview) || Preview.$is("range")(preview)
  const shown: Date | DateRange | undefined = Preview.$match(preview, {
    empty: () => value,
    unreadable: () => value,
    day: ({ value }) => value,
    range: ({ value }) => value
  })
  const anchor = shown instanceof Date ? shown : (shown?.from ?? undefined)
  // The calendar follows a typed date; otherwise the user's own paging.
  const visibleMonth = typedDate ? anchor : month

  const reset = () => {
    setTyped("")
    setMonth(undefined)
  }
  const close = () => setOpen(false)

  const applyTyped = () => {
    if (Preview.$is("day")(preview) && props.mode === "single") {
      props.onChange(preview.value)
      close()
    }
    if (Preview.$is("range")(preview) && props.mode === "range") {
      props.onChange(preview.value)
      if (preview.value.to !== undefined) close()
      else setTyped("")
    }
  }

  const onTypeKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    applyTyped()
  }

  const triggerText =
    props.mode === "single"
      ? props.value === undefined
        ? null
        : (props.format?.(props.value) ?? formatDay(props.value, locale))
      : props.value.from === undefined
        ? null
        : (props.format?.(props.value) ?? formatRange(props.value, locale))

  const result = (
    <TypedResult
      preview={preview}
      unreadable={labels.unreadable}
      locale={locale}
    />
  )

  // Typing straight into the focused trigger: it becomes a text field in
  // place (InlineField), and Enter or leaving it applies what it reads.
  const [typingFrom, setTypingFrom] = useState<string | null>(null)
  // The field starts at the trigger's width and grows with the text.
  const [typingBox, setTypingBox] = useState<
    Readonly<{ width: number; room: number }> | undefined
  >(undefined)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (typingFrom !== null || !refocus.current) return
    refocus.current = false
    triggerRef.current?.focus()
  }, [typingFrom])

  const applyPreview = (next: Preview) => {
    if (Preview.$is("day")(next) && props.mode === "single") {
      props.onChange(next.value)
      return true
    }
    if (Preview.$is("range")(next) && props.mode === "range") {
      props.onChange(next.value)
      return true
    }
    return false
  }

  const startTyping = (event: KeyboardEvent<HTMLButtonElement>) => {
    const printable =
      event.key.length === 1 &&
      event.key !== " " &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    if (!printable || open) return
    event.preventDefault()
    // Its width, and how far it may grow: to 16px before the window's edge.
    const box = event.currentTarget.getBoundingClientRect()
    setTypingBox({
      width: event.currentTarget.offsetWidth,
      room: window.innerWidth - box.left - 16
    })
    setTypingFrom(event.key)
  }

  const twoMonths = useMediaQuery("(min-width: 40rem)")

  if (trigger === undefined && typingFrom !== null)
    return (
      <InlineField
        initial={typingFrom}
        box={typingBox}
        mode={props.mode}
        allowPast={allowPast}
        labels={labels}
        locale={locale}
        className={className}
        apply={applyPreview}
        onEnd={(back) => {
          refocus.current = back
          setTypingFrom(null)
        }}
      />
    )

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next) reset()
      }}
    >
      <PopoverTrigger
        render={
          trigger ?? (
            <Button
              ref={triggerRef}
              type="button"
              variant="field"
              leadingIcon={CalendarDays}
              onKeyDown={startTyping}
              className={cn("min-w-48 justify-start", className)}
            />
          )
        }
      >
        {trigger === undefined ? (
          <>
            {ariaLabel !== undefined && (
              <span className="sr-only">{ariaLabel}: </span>
            )}
            {triggerText === null ? (
              <span className="text-muted-foreground">
                {labels.placeholder}
              </span>
            ) : (
              <TextSwap>{triggerText}</TextSwap>
            )}
          </>
        ) : undefined}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={sideOffset}
        initialFocus={false}
        className="flex max-h-(--available-height) w-auto flex-col overflow-hidden p-0"
      >
        {/* The type line and hint take the calendar's width (w-0
            min-w-full), so a long placeholder doesn't widen the popover. */}
        {hint !== undefined && (
          <p className="w-0 min-w-full px-4 pt-3 text-caption text-muted-foreground">
            {hint}
          </p>
        )}
        <label className="flex h-11 w-0 min-w-full shrink-0 items-center gap-2 border-b border-border/60 px-4">
          <span className="sr-only">{labels.type}</span>
          <input
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the picker opens to type into
            autoFocus
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={onTypeKey}
            placeholder={labels.type}
            aria-invalid={Preview.$is("unreadable")(preview) || undefined}
            className="h-full min-w-0 flex-1 bg-transparent text-body outline-hidden placeholder:text-muted-foreground"
          />
          {result}
        </label>
        <div className="min-h-0 overflow-y-auto overscroll-contain rounded-[inherit] bg-inherit">
          {calendar === null ? null : props.mode === "single" ? (
            <calendar.Calendar
              mode="single"
              autoFocus={false}
              locale={locale}
              navLabels={{
                previous: labels.previousMonth,
                next: labels.nextMonth
              }}
              selected={shown instanceof Date ? shown : undefined}
              onSelect={(date) => {
                props.onChange(date)
                close()
              }}
              disabled={disabled}
              month={visibleMonth}
              onMonthChange={setMonth}
              defaultMonth={anchor}
            />
          ) : (
            <calendar.Calendar
              mode="range"
              autoFocus={false}
              locale={locale}
              navLabels={{
                previous: labels.previousMonth,
                next: labels.nextMonth
              }}
              selected={shown instanceof Date ? undefined : shown}
              onSelect={(range) => {
                setTyped("")
                props.onChange(range ?? { from: undefined, to: undefined })
              }}
              disabled={disabled}
              month={visibleMonth}
              onMonthChange={setMonth}
              defaultMonth={anchor}
              numberOfMonths={twoMonths ? 2 : 1}
            />
          )}
        </div>
        <Tray
          picks={
            props.mode === "single"
              ? (props.quickPicks ?? []).map((pick) => ({
                  label: pick.label,
                  apply: () => props.onChange(pick.value)
                }))
              : (props.quickPicks ?? []).map((pick) => ({
                  label: pick.label,
                  apply: () => props.onChange(pick.value)
                }))
          }
          clear={
            labels.clear === undefined
              ? undefined
              : {
                  label: labels.clear,
                  apply: () =>
                    props.mode === "single"
                      ? props.onChange(undefined)
                      : props.onChange({ from: undefined, to: undefined })
                }
          }
          onDone={close}
        />
      </PopoverContent>
    </Popover>
  )
}

// Clips its child; the theme's scroll-fade-x fades the cut edge, and only
// while something is cut (a scroll-driven fade: no overflow, no fade).
function ClipFade({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <span className="scroll-fade-x flex min-w-0 overflow-hidden [--scroll-fade-size:20px]">
      {children}
    </span>
  )
}

function TypedResult({
  preview,
  unreadable,
  locale,
  fit = false
}: Readonly<{
  preview: Preview
  unreadable: string
  locale: string
  // In a tight field: the value still rolls through TextSwap, at its own
  // width, and gives way before anything else, fading out at the clip edge
  // (Scritto draws in a shadow root, which an ellipsis can't cut); the ↵
  // key never shrinks.
  fit?: boolean
}>) {
  if (Preview.$is("unreadable")(preview))
    return (
      <span
        className={cn(
          "truncate text-caption text-muted-foreground",
          fit && "ml-auto min-w-0 shrink-[100]"
        )}
      >
        {unreadable}
      </span>
    )
  if (Preview.$is("empty")(preview)) return null
  const text = Preview.$is("day")(preview)
    ? formatDay(preview.value, locale)
    : formatRange(preview.value, locale)
  if (fit)
    return (
      <span className="ml-auto flex shrink-[100] items-center gap-1.5 text-caption text-muted-foreground tabular-nums">
        <ClipFade>
          <TextSwap speed="fast" className="max-w-none shrink-0">
            {text}
          </TextSwap>
        </ClipFade>
        <Kbd size="sm" aria-hidden>
          ↵
        </Kbd>
      </span>
    )
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground tabular-nums">
      <TextSwap speed="fast">{text}</TextSwap>
      <Kbd size="sm" aria-hidden>
        ↵
      </Kbd>
    </span>
  )
}

// The trigger as a text field, after typing into it: the same field look,
// the typed text, and what it reads as. Enter or leaving applies a readable
// value (`apply`); Escape cancels; `onEnd(true)` hands focus back.
function InlineField({
  initial,
  box,
  mode,
  allowPast,
  labels,
  locale,
  className,
  apply,
  onEnd
}: Readonly<{
  initial: string
  box: Readonly<{ width: number; room: number }> | undefined
  mode: "single" | "range"
  allowPast: boolean
  labels: DatePickerLabels
  locale: string
  className: string | undefined
  apply: (preview: Preview) => boolean
  onEnd: (refocus: boolean) => void
}>) {
  const [text, setText] = useState(initial)
  const preview = readTyped(useParseDate(), text, mode, allowPast)
  // A placeholder the trigger's size holds its spot in the layout; the
  // field floats over it, so it can grow past a shrink-wrapped container
  // (to the window's edge) without moving anything around it.
  return (
    <span
      className={cn("relative inline-flex h-8 align-middle", className)}
      style={{ width: box?.width }}
    >
      <span
        data-slot="date-picker-inline"
        className={cn(
          buttonVariants({ variant: "field", size: "md", iconLeft: true }),
          // Button sets its corners outside the variants: the md field's.
          "absolute top-0 left-0 z-10 w-max cursor-text justify-start rounded-[16px] [corner-shape:var(--button-corner)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
          // A field doesn't press; the ↵ key sits 8px in, like a key in a button.
          "has-[[data-slot=kbd]]:pr-2 motion-safe:active:scale-100"
        )}
        style={{ minWidth: box?.width, maxWidth: box?.room }}
      >
        <CalendarDays aria-hidden className="size-4 shrink-0" />
        <input
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- typing into the trigger turned it into this field
          autoFocus
          value={text}
          aria-label={labels.type}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={Preview.$is("unreadable")(preview) || undefined}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              onEnd(true)
            }
            if (event.key !== "Enter") return
            event.preventDefault()
            if (apply(preview) || text.trim() === "") onEnd(true)
          }}
          onBlur={() => {
            apply(preview)
            onEnd(false)
          }}
          // Grows with what's typed; the preview gives way first.
          className="[field-sizing:content] h-full min-w-[3ch] shrink bg-transparent text-body outline-hidden"
        />
        <TypedResult
          preview={preview}
          unreadable={labels.unreadable}
          locale={locale}
          fit
        />
      </span>
    </span>
  )
}

type TrayAction = Readonly<{ label: string; apply: () => void }>

// Quick picks at the start, Clear at the end, on the composer's tray tint.
function Tray({
  picks,
  clear,
  onDone
}: Readonly<{
  picks: ReadonlyArray<TrayAction>
  clear: TrayAction | undefined
  onDone: () => void
}>) {
  if (picks.length === 0 && clear === undefined) return null
  const button = (action: TrayAction, end = false) => (
    <Button
      key={action.label}
      type="button"
      variant="ghost"
      size="sm"
      className={cn("px-2.5", end && "ml-auto")}
      onClick={() => {
        action.apply()
        onDone()
      }}
    >
      {action.label}
    </Button>
  )
  return (
    <div className="flex shrink-0 items-center gap-1 bg-(--composer-tray) p-1.5">
      {picks.map((pick) => button(pick))}
      {clear !== undefined && button(clear, true)}
    </div>
  )
}

export { DatePicker }
export type { DateRange }
