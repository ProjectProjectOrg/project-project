import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

type Row = Schema.JsonObject

const PrettyJson = Schema.fromJsonString(Schema.Unknown, { space: 2 })
const encodeJson = Schema.encodeEffect(PrettyJson)

const COLUMN_PREFERENCE = [
  "id",
  "slug",
  "key",
  "title",
  "name",
  "status",
  "role",
  "type"
]

const isPrimitive = (value: Schema.Json) =>
  Predicate.isString(value) ||
  Predicate.isNumber(value) ||
  Predicate.isBoolean(value) ||
  value === null

const isRecord = (value: Schema.Json): value is Row => Predicate.isObject(value)

const cell = (value: Schema.Json | undefined) => {
  if (Predicate.isString(value)) return value.replace(/\s+/g, " ")
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return `${value}`
  }
  return value === null || value === undefined ? "" : "…"
}

const cellText = (value: Schema.Json) =>
  Predicate.isString(value) ? value : ""

export const tableLayout = (rows: ReadonlyArray<Row>) => {
  const first = rows[0]
  if (first === undefined) return undefined
  const preferred = COLUMN_PREFERENCE.filter((key) => key in first)
  const others = Object.keys(first).filter(
    (key) => !preferred.includes(key) && isPrimitive(first[key])
  )
  const picked = [...preferred, ...others].slice(0, 4)
  const cellsOf = (row: Row) => picked.map((key) => cell(row[key]))
  const widths = picked.map((key, index) =>
    Math.min(
      60,
      Math.max(
        key.length,
        ...rows.map((row) => (cellsOf(row)[index] ?? "").length)
      )
    )
  )
  const line = (values: ReadonlyArray<string>, cutAt = widths) =>
    values
      .map((value, index) =>
        value.length > (cutAt[index] ?? 0)
          ? `${value.slice(0, (cutAt[index] ?? 1) - 1)}…`
          : value.padEnd(widths[index] ?? 0)
      )
      .join("  ")
      .trimEnd()
  return {
    header: line(picked.map((key) => key.toUpperCase())),
    row: (row: Row) => line(cellsOf(row)),
    laterRow: (row: Row) =>
      line(
        cellsOf(row),
        picked.map(() => 60)
      )
  }
}

const table = (rows: ReadonlyArray<Row>) => {
  const layout = tableLayout(rows)
  return layout === undefined
    ? "No results."
    : [layout.header, ...rows.map(layout.row)].join("\n")
}

const flatten: (
  record: Row,
  prefix?: string
) => ReadonlyArray<readonly [string, Schema.Json]> = (record, prefix = "") =>
  Object.entries(record).flatMap(([key, value]) =>
    isRecord(value)
      ? flatten(value, `${prefix}${key}.`)
      : [[`${prefix}${key}`, value] as const]
  )

const isValues = (value: Schema.Json): value is Schema.JsonArray =>
  Array.isArray(value) && value.every(isPrimitive)

const shortCell = (value: Schema.Json) =>
  isValues(value)
    ? value.length === 0
      ? "none"
      : value.map(cell).join(", ")
    : cell(value)

const details = (record: Row) => {
  const entries = flatten(record)
  const short = entries.filter(
    ([, value]) =>
      isValues(value) ||
      (isPrimitive(value) &&
        !(Predicate.isString(value) && value.includes("\n")))
  )
  const long = entries.filter(
    ([, value]) => Predicate.isString(value) && value.includes("\n")
  )
  const width = Math.max(0, ...short.map(([key]) => key.length))
  const lists = entries.filter(
    (entry): entry is readonly [string, ReadonlyArray<Row>] =>
      isRows(entry[1]) && entry[1].length > 0
  )
  return [
    ...short.map(
      ([key, value]) => `${`${key}:`.padEnd(width + 2)}${shortCell(value)}`
    ),
    ...lists.map(([key, rows]) => `\n${key}:\n${table(rows)}`),
    ...long.map(([key, value]) => `\n${key}:\n${cellText(value)}`)
  ].join("\n")
}

export const isRows = (value: Schema.Json): value is ReadonlyArray<Row> =>
  Array.isArray(value) && value.every(isRecord)

export type ResultLayout = "table" | "details"

export const human = (value: Schema.Json, layout: ResultLayout = "table") => {
  const renderRows = (rows: ReadonlyArray<Row>) =>
    layout === "table"
      ? table(rows)
      : rows.length === 0
        ? "No results."
        : rows.map(details).join("\n\n")
  if (isRows(value)) return renderRows(value)
  if (isRecord(value)) {
    if (value["items"] !== undefined && isRows(value["items"])) {
      const more = Predicate.isString(value["nextCursor"])
        ? `\n\nMore results: pass --cursor ${value["nextCursor"]}`
        : ""
      const { items, nextCursor, ...context } = value
      const contextText = layout === "details" ? details(context) : ""
      return (
        [renderRows(items), contextText]
          .filter((text) => text !== "")
          .join("\n\n") + more
      )
    }
    return details(value)
  }
  return cell(value)
}

export const printResult = (
  value: Schema.Json,
  json: boolean,
  layout: ResultLayout = "table"
) =>
  json
    ? Effect.flatMap(encodeJson(value).pipe(Effect.orDie), Console.log)
    : Console.log(human(value, layout))
