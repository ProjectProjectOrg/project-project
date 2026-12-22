import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const isRealDay = (value: string) =>
  !value.startsWith("0000") &&
  Option.exists(
    DateTime.make(`${value}T00:00:00Z`),
    (date) => DateTime.formatIsoDateUtc(date) === value
  )

export const DueDate = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
    Schema.makeFilter(isRealDay, { expected: "a day that exists" })
  )
)
export type DueDate = typeof DueDate.Type
