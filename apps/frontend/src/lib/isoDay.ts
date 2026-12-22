import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"

export const isoDay = (date: Date) => {
  const year = `${date.getFullYear()}`.padStart(4, "0")
  const month = `${date.getMonth() + 1}`.padStart(2, "0")
  const day = `${date.getDate()}`.padStart(2, "0")
  return `${year}-${month}-${day}`
}

export const dayOfIso = (iso: string) =>
  Option.getOrUndefined(
    Option.map(
      DateTime.makeZoned(iso, {
        timeZone: DateTime.zoneMakeLocal(),
        adjustForTimeZone: true
      }),
      DateTime.toDateUtc
    )
  )
