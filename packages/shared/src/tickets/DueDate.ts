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

export const DUE_REASON_MAX_LENGTH = 500

export const DueReason = Schema.String.pipe(
  Schema.check(Schema.isMaxLength(DUE_REASON_MAX_LENGTH))
)

export const DueChange = Schema.Struct({
  from: Schema.NullOr(DueDate),
  to: Schema.NullOr(DueDate),
  by: Schema.String,
  at: Schema.DateFromString,
  reason: Schema.optionalKey(Schema.String)
})
export type DueChange = typeof DueChange.Type

export const summarizeDueHistory = (history: ReadonlyArray<DueChange>) => {
  const [first] = history
  if (first === undefined) return null
  const changes = first.from === null ? history.slice(1) : history
  if (changes.length === 0) return null
  return {
    first: first.from ?? first.to,
    moves: changes.filter((change) => change.to !== null).length,
    changes
  }
}
