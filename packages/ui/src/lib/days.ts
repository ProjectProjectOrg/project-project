import * as DateTime from "effect/DateTime"

export const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday"
] as const

export const localToday = (now: DateTime.DateTime) =>
  DateTime.startOf(DateTime.setZone(now, DateTime.zoneMakeLocal()), "day")
