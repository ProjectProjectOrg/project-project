import * as chrono from "chrono-node"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"

import { localToday, WEEKDAYS } from "./days"

// Typed dates, read by chrono-node: "today", "fri", "next week", "in 3
// days", "nov 20", "20/11", and ranges such as "mon - fri", "nov 16 to nov
// 27" or "monday next week until two weeks later". On top of chrono:
// - every result is a whole local day (a DateTime.Zoned at midnight);
// - a range's end is read from its start, so "until two weeks later" means
//   two weeks after the start, not after today;
// - "<start> for <n> days|weeks" sets the length from the start.
// Used by DatePicker's type line and ⌘K's sprint scheduling.
//
// `parseDay` and `parseRange` read today from the Clock; the `…At` variants
// take it, for render paths and tests.

const dayOf = (date: Date) => localToday(DateTime.makeUnsafe(date))

export type ParseOptions = Readonly<{
  // Days before today read as nothing unless this is on. Off, a bare
  // weekday ("fri") means the coming one.
  allowPast?: boolean
}>

export type DayRange = Readonly<{
  from: DateTime.Zoned
  // None: a start without an end ("fri").
  to: Option.Option<DateTime.Zoned>
}>

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec"
]
const MONTH = `(?:${MONTHS.join("|")})`
const NUMERIC_DAY = new RegExp(
  `(?<![\\d/.-]|${MONTH}[a-z]*\\.?\\s*)(\\d{1,2})[/.-](\\d{1,2})(?:[/.-](\\d{4}|\\d{2}))?(?![\\d/-]|\\.\\d|\\s*${MONTH})`,
  "giu"
)

const monthName = (month: string) => MONTHS[Number(month) - 1]

// Numeric dates read day first: "10/12" becomes "10 dec" before chrono sees
// it, and "12/20" reads as nothing rather than as December 20.
const dayFirst = (text: string) =>
  [...text.matchAll(NUMERIC_DAY)].some(
    ([, , month = ""]) => monthName(month) === undefined
  )
    ? null
    : text.replace(
        NUMERIC_DAY,
        (_, day: string, month: string, year: string | undefined) =>
          [day, monthName(month), year?.length === 2 ? `20${year}` : year]
            .filter((part) => part !== undefined)
            .join(" ")
      )

const read = (text: string, reference: DateTime.Zoned, allowPast: boolean) => {
  const normalized = dayFirst(text)
  return normalized === null
    ? []
    : chrono.parse(normalized, DateTime.toDateUtc(reference), {
        forwardDate: !allowPast
      })
}

const notBefore =
  (today: DateTime.Zoned, allowPast: boolean) => (day: DateTime.Zoned) =>
    allowPast || !DateTime.isLessThan(day, today)

export const parseDayAt = (
  input: string,
  now: DateTime.DateTime,
  { allowPast = false }: ParseOptions = {}
) => {
  const today = localToday(now)
  return Option.fromNullishOr(read(input.trim(), today, allowPast)[0]).pipe(
    Option.map((result) => dayOf(result.start.date())),
    Option.filter(notBefore(today, allowPast))
  )
}

// Splits "<start> <connector> <end>" so the end can be read from the start.
const CONNECTOR = /\s+(?:until|till|through|to|-|–)\s+/iu
const FOR_LENGTH = /^for\s+/iu
const DAY_MS = 86_400_000

const daysBetween = (from: DateTime.Zoned, to: DateTime.Zoned) =>
  Math.round(
    (DateTime.toEpochMillis(to) - DateTime.toEpochMillis(from)) / DAY_MS
  )

const isWeekday = (text: string) => {
  const word = text.trim().toLowerCase()
  return word.length >= 3 && WEEKDAYS.some((day) => day.startsWith(word))
}

// "fri" in "mon - fri" is the next one; "nov 16" in "nov 27 to nov 16" stays.
const readEnd = (text: string, from: DateTime.Zoned) =>
  read(text, from, !isWeekday(text))[0]

export const parseRangeAt = (
  input: string,
  now: DateTime.DateTime,
  { allowPast = false }: ParseOptions = {}
) => {
  const today = localToday(now)
  const text = input.trim()
  const [first, second] = read(text, today, allowPast)
  if (first === undefined) return Option.none()
  const from = dayOf(first.start.date())
  if (!notBefore(today, allowPast)(from)) return Option.none()

  const chronoEnd = first.end
  if (chronoEnd !== undefined && chronoEnd !== null) {
    const parts = first.text.split(CONNECTOR)
    const endText = parts.length > 1 ? parts.slice(1).join(" ") : ""
    const end = Option.fromNullishOr(readEnd(endText, from)).pipe(
      Option.map((result) => dayOf(result.start.date())),
      Option.orElse(() => Option.some(dayOf(chronoEnd.date())))
    )
    return end.pipe(
      Option.filter((to) => !DateTime.isLessThan(to, from)),
      Option.map((to) => ({ from, to: Option.some(to) }))
    )
  }

  // "for 2 weeks": chrono reads the length as a date that far from today;
  // apply the same length to the start instead.
  if (second !== undefined && FOR_LENGTH.test(second.text)) {
    const length = daysBetween(today, dayOf(second.start.date()))
    return length < 1
      ? Option.none()
      : Option.some({
          from,
          to: Option.some(DateTime.add(from, { days: length - 1 }))
        })
  }
  return Option.some({ from, to: Option.none() })
}

export const parseDay = (input: string, options?: ParseOptions) =>
  Effect.map(DateTime.now, (now) => parseDayAt(input, now, options))

export const parseRange = (input: string, options?: ParseOptions) =>
  Effect.map(DateTime.now, (now) => parseRangeAt(input, now, options))
